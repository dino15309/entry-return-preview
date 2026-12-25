'use strict';

const OnlineApp = require('oap-sdk/src/core/OnlineApp.js');
const logger = require('oap-sdk/src/logging/logging').getSDKLogger();
const tileId = '63951d22-ffd9-4afd-a10e-758e4e25ce82';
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
        this.pendingLaunch = false;
        this.openRequested = false;
        this.errors = new Set();
        this.reportedVisible = false;
        this.foregroundRegistered = false;
        this.openTimer = null;
        this.startTimer = null;
        this.milestones = new Set();
        this.stage = 'start';
        this.on('error', () => this.fail('SDK event'));
        this.on('shutdown', () => this.stop());
        this.on('initialized', () => {
            if (this.initializing || this.stopped) return;
            clearTimeout(this.startTimer);
            this.initializing = true;
            this.initialize().catch(() => this.stop(this.stage));
        });
        this.on('entryPointExecute', id => {
            if (id !== tileId || this.stopped) return;
            if (!this.ready) {
                this.pendingLaunch = true;
                return;
            }
            return this.open();
        });
        this.on('changeVisibility', data => {
            if (data && data.visible === false) this.setVisible(false);
        });
    }

    note(name) {
        if (this.milestones.has(name)) return;
        this.milestones.add(name);
        logger.info('Entry Return: ' + name);
    }

    fail(stage) {
        if (this.errors.has(stage)) return;
        this.errors.add(stage);
        // Stage names are fixed. SDK errors can contain runtime data.
        logger.error('Entry Return: error at ' + stage);
    }

    stop(stage) {
        clearTimeout(this.startTimer);
        clearTimeout(this.openTimer);
        this.stopped = true;
        this.ready = this.active = this.pendingLaunch = false;
        if (stage) this.fail(stage);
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
            Promise.resolve(invoke()).then(() => clearTimeout(timer), () => {
                clearTimeout(timer);
                this.fail(stage);
            });
        } catch (err) {
            clearTimeout(timer);
            this.fail(stage);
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
        const failed = stage => {
            if (this.stopped) return;
            this.fail(stage);
            if (this.openTimer !== timer) return;
            this.setVisible(false);
        };
        const timer = setTimeout(() => failed('screen visible timeout'), 10000);
        timer.unref();
        this.openTimer = timer;
        try {
            Promise.resolve(this.rhmiApplication.openEntryState(tileId))
                .catch(() => failed('open screen'));
        } catch (err) {
            failed('open screen');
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

    async initialize() {
        this.stage = 'resolve UI';
        this.note('SDK initialized event');
        const rhmi = this.rhmiApplication;
        if (!rhmi) {
            this.fail('missing RHMI');
            await this.step('acknowledge ready', () => this.initialized());
            if (!this.stopped) this.note('ready acknowledged without UI');
            this.stop();
            return;
        }
        const tile = this.getEntryPoints().find(point => point.getDescription().uuid === tileId);
        const screen = rhmi.getByName('EntryReturnPreview');
        const status = rhmi.getByName('EntryReturnStatus');
        const rows = modes.map(mode => rhmi.getByName('EntryReturn' + mode));
        if (!tile || !screen || !status || rows.some(row => !row)) {
            throw new Error('missing entry point or component');
        }
        const paint = focus => Promise.resolve().then(() => status.setValue(0, 'Text',
            'Saved: ' + this.saved + (focus ? '  |  Preview: ' + focus : ''), 'Text'))
            .catch(() => this.fail('paint'));
        rows.forEach((row, i) => {
            row.on('focus', event => {
                const focused = event && on(event.value);
                if (this.active && focused) return paint(modes[i]);
            });
            row.on('action', () => {
                if (!this.active) return;
                this.saved = modes[i];
                return paint();
            });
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
        this.stage = 'resolve foreground';
        const visibility = this.getVisibilityData && this.getVisibilityData();
        const lastEntry = () => this.getLastExecutedEntryPointUuid && this.getLastExecutedEntryPointUuid();
        if (foreground.includes((visibility && visibility.reason) || this.startReason)
                || this.pendingLaunch || lastEntry() === tileId) {
            this.registerForeground();
        }
        if (this.stopped) return;
        await this.step('acknowledge ready', () => this.initialized());
        if (this.stopped) return;
        this.ready = true;
        this.note('ready acknowledged');
        this.stage = 'runtime';
        const launch = this.pendingLaunch || lastEntry() === tileId;
        this.pendingLaunch = false;
        if (launch) this.open();
    }
}

const app = new EntryReturnPreview();
app.note('starting');
app.startTimer = setTimeout(() => app.stop('SDK initialized event timeout'), 10000);
app.startTimer.unref();
Promise.resolve().then(() => app.start()).catch(() => app.stop('start'));