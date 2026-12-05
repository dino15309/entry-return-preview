'use strict';

const OnlineApp = require('oap-sdk/src/core/OnlineApp.js');
const tileId = '63951d22-ffd9-4afd-a10e-758e4e25ce82';
const modes = ['Adaptive', 'Fixed'];
const on = value => value === true || value === 1 || value === 'true' || value === '1';

class EntryReturnPreview extends OnlineApp {
    constructor() {
        super();
        this.saved = modes[0];
        this.active = false;
        this.bound = false;
        this.ready = false;
        this.on('error', () => { this.ready = this.active = false; });
        this.on('shutdown', () => { this.ready = this.active = false; });
        this.on('initialized', () => this.bindUi().catch(() => { this.ready = false; }));
        this.on('entryPointExecute', id => {
            if (this.ready && id === tileId) {
                return Promise.resolve().then(() => this.rhmiApplication.openEntryState(tileId))
                    .catch(() => { this.ready = this.active = false; });
            }
        });
    }

    async bindUi() {
        const rhmi = this.rhmiApplication;
        if (this.bound || !rhmi) return;
        const tile = this.getEntryPoints().find(point => point.getDescription().uuid === tileId);
        const screen = rhmi.getByName('EntryReturnPreview');
        const status = rhmi.getByName('EntryReturnStatus');
        const rows = modes.map(mode => rhmi.getByName('EntryReturn' + mode));
        if (!tile || !screen || !status || rows.some(row => !row)) return;
        this.bound = true;
        const paint = focus => Promise.resolve().then(() => status.setValue(0, 'Text',
            'Saved: ' + this.saved + (focus ? '  |  Preview: ' + focus : ''), 'Text'))
            .catch(() => { this.ready = this.active = false; });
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
            this.active = !!(this.ready && event && on(event.visible));
            if (this.active) return paint();
        });
        await screen.updateResources();
        await tile.init();
        await rhmi.mapEntryState(tileId, screen);
        await tile.setAvailability('ENABLED');
        this.ready = true;
    }
}

const app = new EntryReturnPreview();
app.start().catch(() => { app.ready = app.active = false; });
