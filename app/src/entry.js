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
        this.firstError = false;
        this.milestones = new Set();
        this.stage = 'start';
        this.on('error', () => this.stop(this.stage));
        this.on('shutdown', () => this.stop());
        this.on('initialized', () => {
            if (this.initializing || this.stopped) return;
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
        if (this.firstError) return;
        this.firstError = true;
        // Stage names are fixed. SDK errors can contain runtime data.
        logger.error('Entry Return: first error at ' + stage);
    }

    stop(stage) {
        this.stopped = true;
        this.ready = this.active = this.pendingLaunch = false;
        if (stage) this.fail(stage);
    }

    async open() {
        if (this.openRequested || this.stopped) return;
        this.openRequested = true;
        this.note('opening screen');
        try {
            await this.rhmiApplication.openEntryState(tileId);
        } catch (err) {
            this.openRequested = false;
            this.fail('open screen');
        }
    }

    setVisible(visible) {
        if (!this.ready || this.stopped || this.active === visible) return;
        this.active = visible;
        this.openRequested = visible;
        if (visible) this.note('screen visible');
        Promise.resolve().then(() => {
            if (this.stopped || this.active !== visible) return;
            return Promise.all(visible
                ? [this.registerActive(), this.registerHmiVisible()]
                : [this.unregisterHmiVisible(), this.registerInactive()]);
        }).catch(() => this.fail('visibility status'));
    }

    async initialize() {
        this.stage = 'resolve UI';
        this.note('SDK initialized event');
        const rhmi = this.rhmiApplication;
        if (!rhmi) throw new Error('missing RHMI');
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
        this.stage = 'update resources';
        await screen.updateResources();
        if (this.stopped) return;
        this.note('resources ready');
        this.stage = 'initialize tile';
        await tile.init();
        if (this.stopped) return;
        this.stage = 'map tile';
        await rhmi.mapEntryState(tileId, screen);
        if (this.stopped) return;
        this.stage = 'enable tile';
        await tile.setAvailability('ENABLED');
        if (this.stopped) return;
        this.note('tile enabled');
        this.stage = 'register foreground';
        const visibility = this.getVisibilityData && this.getVisibilityData();
        const lastEntry = () => this.getLastExecutedEntryPointUuid && this.getLastExecutedEntryPointUuid();
        if (foreground.includes((visibility && visibility.reason) || this.startReason)
                || this.pendingLaunch || lastEntry() === tileId) {
            await this.registerActive();
        }
        if (this.stopped) return;
        this.stage = 'acknowledge ready';
        await this.initialized();
        if (this.stopped) return;
        this.ready = true;
        this.note('ready acknowledged');
        this.stage = 'runtime';
        const launch = this.pendingLaunch || lastEntry() === tileId;
        this.pendingLaunch = false;
        if (launch) await this.open();
    }
}

const app = new EntryReturnPreview();
app.note('starting');
Promise.resolve().then(() => app.start()).catch(() => app.stop('start'));
