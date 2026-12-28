'use strict';

const started = process.hrtime();
const emitted = new Set();
let logger;
let localLog;
try {
    // OAP starts in the app's data directory. Keep only the current run.
    const fs = require('fs');
    const file = 'deano_entry_return_preview.log';
    fs.writeFileSync(file, '', { mode: 0o600 });
    localLog = line => fs.appendFileSync(file, line + '\n');
} catch (err) {
    // The console and SDK logger remain available on read-only hosts.
}
function trace(stage, error) {
    if (emitted.has(stage) || emitted.size >= 64) return;
    emitted.add(stage);
    const elapsed = process.hrtime(started);
    const ms = elapsed[0] * 1000 + Math.floor(elapsed[1] / 1e6);
    let detail = '';
    if (error) {
        const kind = ['TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'Error']
            .includes(error.name) ? error.name : 'Error';
        const message = typeof error.message === 'string' ? error.message : '';
        const reason = /cannot find module/i.test(message) ? 'module unavailable'
            : /not a function/i.test(message) ? 'method unavailable'
            : /timeout/i.test(message) ? 'timeout'
            : /missing entry point or component/.test(message) ? 'missing entry point or component'
            : 'details withheld';
        detail = ' ' + kind + ' ' + reason;
    }
    const line = 'Drive Routines 0.1.10 +' + ms + 'ms ' + stage + detail;
    if (localLog) {
        try { localLog(line); } catch (err) { localLog = null; }
    }
    try { console.error(line); } catch (err) { /* SDK logging may still work. */ }
    if (logger) {
        try { logger.info(line); } catch (err) { /* Keep the console trace. */ }
    }
}

let OnlineApp;
let phase = 'import OnlineApp';
trace('bundle entry');
try {
    trace(phase);
    OnlineApp = require('oap-sdk/src/core/OnlineApp.js');
    phase = 'import logger';
    trace(phase);
    logger = require('oap-sdk/src/logging/logging').getSDKLogger();
} catch (err) {
    trace('failed ' + phase, err);
    throw err;
}
const appId = 'deano_entry_return_preview';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const modes = ['Adaptive', 'Fixed'];
const on = value => value === true || value === 1 || value === 'true' || value === '1';
const foreground = ['ENTRY_POINT', 'LUM', 'BOOKMARK', 'START_WIDGET', 'TRIGGER_HMI', 'SPEECH_COMMAND'];

class EntryReturnPreview extends OnlineApp {
    constructor() {
        super();
        this.saved = modes[0];
        this.active = false;
        this.initializing = false;
        this.ready = false;
        this.stopped = false;
        this.pendingLaunch = new Set();
        this.sawEntryRequest = false;
        this.acknowledged = false;
        this.foregroundStart = false;
        this.closed = false;
        this.binding = false;
        this.handlersAttached = false;
        this.tileId = null;
        this.openRequested = false;
        this.errors = new Set();
        this.reportedVisible = false;
        this.foregroundRegistered = false;
        this.openTimer = null;
        this.startTimer = null;
        this.milestones = new Set();
        this.stage = 'start';
        this.on('error', err => this.fail('SDK event', err));
        this.on('shutdown', () => {
            if (this.closed) return;
            this.closed = true;
            this.stop();
            this.note('shutdown');
            if (typeof this.destroyBundles === 'function') {
                Promise.resolve().then(() => this.destroyBundles()).catch(err => this.fail('shutdown', err));
            }
        });
        this.on('initialized', () => {
            if (this.initializing || this.stopped) return;
            clearTimeout(this.startTimer);
            this.initializing = true;
            this.initialize().catch(err => this.stop(this.stage, err));
        });
        this.on('entryPointExecute', id => {
            if (this.stopped) return;
            if (id != null) this.sawEntryRequest = true;
            if (typeof id !== 'string' || !uuid.test(id) || (this.tileId && id !== this.tileId)) return;
            if (!this.ready) {
                if (this.pendingLaunch.size < 16) this.pendingLaunch.add(id);
                this.resumeScreen();
                return;
            }
            return this.open();
        });
        this.on('changeVisibility', data => {
            if (!data || this.stopped) return;
            if (on(data.visible)) {
                this.note('foreground visibility');
                this.resumeScreen();
            } else if (data.visible === false) {
                this.setVisible(false);
            }
        });
    }

    note(name) {
        if (this.milestones.has(name)) return;
        this.milestones.add(name);
        trace(name);
    }

    fail(stage, error) {
        if (this.errors.has(stage)) return;
        this.errors.add(stage);
        // Stage names are fixed. SDK errors can contain runtime data.
        trace('error at ' + stage, error);
    }

    stop(stage, error) {
        clearTimeout(this.startTimer);
        clearTimeout(this.openTimer);
        this.stopped = true;
        this.ready = this.active = false;
        this.pendingLaunch.clear();
        if (stage) this.fail(stage, error);
    }

    // A stalled SDK operation must not keep the app waiting indefinitely.
    async step(stage, invoke) {
        this.stage = stage;
        this.note('begin ' + stage);
        let timer;
        const timeout = new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(new Error('timeout')), 10000);
        });
        try {
            await Promise.race([invoke(), timeout]);
        } finally {
            clearTimeout(timer);
        }
    }

    // Status reporting is advisory. Never put it on the readiness path.
    report(stage, invoke) {
        this.note('begin ' + stage);
        const timer = setTimeout(() => this.fail(stage + ' timeout'), 10000);
        timer.unref();
        try {
            Promise.resolve(invoke()).then(() => clearTimeout(timer), err => {
                clearTimeout(timer);
                this.fail(stage, err);
            });
        } catch (err) {
            clearTimeout(timer);
            this.fail(stage, err);
        }
    }

    registerForeground() {
        if (this.foregroundRegistered) return;
        this.foregroundRegistered = true;
        this.report('register foreground', () => this.registerActive());
    }

    reportVisible() {
        if (this.reportedVisible) return;
        this.registerForeground();
        this.reportedVisible = true;
        this.report('register visible', () => this.registerHmiVisible());
    }

    open() {
        if (this.openRequested || this.stopped || !this.ready) return;
        this.openRequested = true;
        this.reportVisible();
        this.note('opening screen');
        const failed = (stage, err) => {
            if (this.stopped) return;
            this.fail(stage, err);
            if (this.openTimer !== timer) return;
            this.setVisible(false);
        };
        const timer = setTimeout(() => failed('screen visible timeout'), 10000);
        timer.unref();
        this.openTimer = timer;
        try {
            Promise.resolve(this.rhmiApplication.openEntryState(this.tileId))
                .catch(err => failed('open screen', err));
        } catch (err) {
            failed('open screen', err);
        }
    }

    setVisible(visible) {
        if (!this.ready || this.stopped) return;
        clearTimeout(this.openTimer);
        this.openTimer = null;
        this.active = this.openRequested = visible;
        if (visible) {
            this.note('screen visible');
            this.reportVisible();
        } else {
            if (this.reportedVisible) {
                this.report('unregister visible', () => this.unregisterHmiVisible());
            }
            if (this.foregroundRegistered) {
                this.report('unregister foreground', () => this.registerInactive());
            }
            this.reportedVisible = this.foregroundRegistered = false;
        }
    }

    resumeScreen() {
        if (!this.initializing || this.ready || this.binding || this.stopped || !this.acknowledged) return;
        if (!this.rhmiApplication) return;
        this.prepare().catch(err => this.stop(this.stage, err));
    }

    async prepare() {
        this.binding = true;
        let bound = false;
        try {
            if (this.rhmiApplication) {
                await this.bindScreen();
                bound = true;
            } else this.note('screenless startup');
        } catch (err) {
            if (this.stopped) return;
            this.fail(this.stage, err);
            // A later foreground event can retry setup without duplicating listeners.
        }
        if (this.stopped) return;
        if (this.foregroundStart) this.registerForeground();
        if (!this.acknowledged) {
            await this.step('acknowledge ready', () => this.initialized());
            if (this.stopped) return;
            this.acknowledged = true;
            this.note('ready acknowledged');
        }
        this.binding = false;
        if (bound) this.finishLaunch();
    }

    async initialize() {
        this.stage = 'resolve UI';
        this.note('SDK initialized event');
        try {
            const cfg = this.config || this._config;
            const flag = key => cfg && typeof cfg[key] === 'boolean' ? String(cfg[key]) : 'unknown';
            this.note('config RHMI=' + flag('rhmiLoadingEnabled') + ' entry=' + flag('entryPointLoadingEnabled'));
        } catch (err) {
            this.fail('read config', err);
        }
        try {
            const visibility = this.getVisibilityData && this.getVisibilityData();
            this.foregroundStart = foreground.includes((visibility && visibility.reason) || this.startReason);

        } catch (err) {
            this.fail('resolve foreground', err);
        }
        await this.prepare();
    }

    async bindScreen() {
        this.stage = 'resolve UI';
        const rhmi = this.rhmiApplication;
        const description = this.appDescription && this.appDescription.application;
        const entries = description && description.entryPoints;
        if (!Array.isArray(entries) || entries.length !== 1 || (description.name && description.name !== appId) ||
                typeof entries[0].uuid !== 'string' || !uuid.test(entries[0].uuid)) {
            throw new Error('missing entry point or component');
        }
        const points = this.getEntryPoints();
        this.note('manager entry count ' + Math.min(points.length, 100));
        const matches = points.filter(point => {
            const id = point.getDescription().uuid;
            if (id !== entries[0].uuid) return false;
            this.note('manager entry ' + id);
            return true;
        });
        if (matches.length !== 1) {
            this.note(matches.length ? 'ambiguous manager entry' : 'missing manager entry');
            throw new Error('missing entry point or component');
        }
        const tile = matches[0];
        const tileId = tile.getDescription().uuid;
        if (tileId !== entries[0].uuid) throw new Error('missing entry point or component');
        this.tileId = tileId;
        this.note('selected unique app entry ' + tileId);
        const screen = rhmi.getByName('EntryReturnPreview');
        const list = rhmi.getByName('ReturnMode');
        const preview = rhmi.getByName('ReturnDetails');
        if (!screen || !list || !preview) throw new Error('missing entry point or component');
        const paint = row => {
            const choice = modes[row] || this.saved;
            const caption = choice === 'Adaptive'
                ? 'Adaptive · Preview a return based on the last position.'
                : 'Fixed · Preview a return to a preset position.';
            return Promise.resolve().then(() => preview.setValue(0, 'Description', caption, 'Text'))
                .then(() => preview.setValue(0, 'Illustration', 'seat.png', 'ResourceId'))
                .catch(err => this.fail('paint', err));
        };
        if (!this.handlersAttached) {
            this.handlersAttached = true;
            list.on('focus', event => {
                if (this.active && event && (on(event.value) || event.value == null)) paint(event.row);
            });
            list.on('action', event => {
                if (!this.active || !event || !Number.isInteger(event.row) || !modes[event.row]) return;
                this.saved = modes[event.row];
                Promise.resolve().then(() => list.setValue('SelectedItem', event.row, 'UInt'))
                    .catch(err => this.fail('select', err));
                paint(event.row);
            });
            screen.on('visible', event => {
                this.setVisible(!!(event && on(event.visible)));
                if (this.active) return paint();
            });
            rhmi.on('applicationStackChanged', stack => {
                if (!this.ready || this.stopped || !stack || !Object.keys(stack).length) return;
                if (Object.prototype.hasOwnProperty.call(stack, 'ROOT_APP')) {
                    this.reportVisible();
                } else {
                    this.setVisible(false);
                }
            });
            rhmi.on('restoreHmi', () => {
                if (this.active && !this.stopped) paint();
            });
        }
        await this.step('update resources', () => screen.updateResources());
        if (this.stopped) return;
        this.note('resources ready');
        await this.step('initialize tile', () => tile.init());
        if (this.stopped) return;
        await this.step('map tile', () => rhmi.mapEntryState(tileId, screen));
        if (this.stopped) return;
        await this.step('enable tile', () => tile.setAvailability('ENABLED'));
        if (this.stopped) return;
        this.note('tile enabled');
    }

    finishLaunch() {
        this.ready = true;
        this.stage = 'runtime';
        let last;
        try {
            last = this.getLastExecutedEntryPointUuid && this.getLastExecutedEntryPointUuid();
        } catch (err) {
            this.fail('last entry', err);
        }
        const tileId = this.tileId;
        const requested = this.pendingLaunch.has(tileId) || last === tileId;
        const fallback = this.foregroundStart && !last && !this.sawEntryRequest;
        if (fallback) this.note('foreground single tile fallback');
        const launch = requested || fallback;
        if (this.foregroundStart && launch) this.reportVisible();
        this.pendingLaunch.clear();
        if (launch) this.open();
        else this.note('waiting for matching entry');
    }
}

let app;
trace('constructor');
try {
    app = new EntryReturnPreview();
} catch (err) {
    trace('constructor failed', err);
    throw err;
}
app.note('starting');
app.startTimer = setTimeout(() => app.fail('SDK initialized event timeout'), 10000);
app.startTimer.unref();
try {
    Promise.resolve(app.start()).catch(err => app.stop('start', err));
} catch (err) {
    app.stop('start', err);
}