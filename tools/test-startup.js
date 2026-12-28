'use strict';

const assert = require('assert');
const fs = require('fs');
const EventEmitter = require('events');
const path = require('path');
const runner = process.argv[2];
const bundle = path.join(path.dirname(runner), 'app.js');
const tileId = '63951d22-ffd9-4afd-a10e-758e4e25ce82';
const flush = () => new Promise(resolve => setImmediate(resolve));

async function fixture(options) {
    const calls = [];
    const id = options.id || tileId;
    const errors = [];
    const notes = [];
    let releaseResources;
    const resources = new Promise(resolve => { releaseResources = resolve; });
    const screen = new EventEmitter();
    const adaptive = new EventEmitter();
    const fixed = new EventEmitter();
    screen.updateResources = () => { calls.push('resources'); return options.resourceError ? Promise.reject(new Error("private synthetic input")) : resources; };
    const tile = {
        getDescription: () => ({ uuid: options.mismatch ? "11111111-2222-4333-8444-555555555555" : id }),
        async init() {
            calls.push('tile init');
            if (options.setupError) throw new Error('private synthetic input');
        },
        async setAvailability(mode) { assert.strictEqual(mode, 'ENABLED'); calls.push('enabled'); },
    };
    const list = new EventEmitter();
    list.setValue = (cell, row, type) => {
        assert.deepStrictEqual([cell, type], ['SelectedItem', 'UInt']);
        calls.push('selected ' + row);
    };
    const cells = {
        EntryReturnPreview: screen, ReturnMode: list,
        ReturnDetails: { setValue(row, field, value, type) {
            assert.strictEqual(row, 0);
            if (field === 'Description') calls.push(value);
            else assert.deepStrictEqual([field, value, type], ['Illustration', 'seat.png', 'ResourceId']);
        } },
    };
    let app;
    class MockOnlineApp extends EventEmitter {
        constructor() {
            super();
            app = this;
            this.appDescription = { application: { entryPoints: [{ name: 'deano_entry_return_preview', uuid: id }] } };
            if (options.badOwner) this.appDescription.application.name = 'other';
            if (options.unnamed) delete this.appDescription.application.entryPoints[0].name;
            this.host = Object.assign(new EventEmitter(), {
                getByName: name => options.missingWidget && name === 'ReturnMode' ? null : cells[name],
                async mapEntryState(id, state) {
                    assert.strictEqual(id, options.id || tileId);
                    assert.strictEqual(state, screen);
                    calls.push('mapped');
                    if (options.mapError) throw new Error('private synthetic input');
                },
                async openEntryState(id) {
                    assert.strictEqual(id, options.id || tileId);
                    calls.push('opened');
                    if (options.open) return options.open;
                    if (options.openError && calls.filter(call => call === 'opened').length === 1) {
                        throw new Error('private synthetic input');
                    }
                },
            });
            this.rhmiApplication = options.missingHost ? null : this.host;
        }
        async destroyBundles() { calls.push('destroy'); }
        async start() { calls.push('start'); if (!options.noEvent) this.emit('initialized'); }
        getEntryPoints() { return options.missingTile ? [] : options.duplicate ? [tile, tile] : [tile]; }
        getVisibilityData() { return { reason: options.reason }; }
        getLastExecutedEntryPointUuid() { return options.last; }
        async registerActive() {
            calls.push('active');
            if (options.activeError) throw new Error('private synthetic input');
            return options.active;
        }
        async initialized() {
            calls.push('ready');
            if (options.readyError) throw new Error('private synthetic input');
            return options.ready;
        }
        async registerHmiVisible() {
            calls.push('visible');
            if (options.visibleError) throw new Error('private synthetic input');
        }
        async unregisterHmiVisible() { calls.push('hidden'); }
        async registerInactive() { calls.push('inactive'); }
    }
    global.previewStartup = {
        OnlineApp: MockOnlineApp,
        logger: { info: note => {
            assert(!note.includes('private synthetic input'));
            notes.push(note);
            const match = note.match(/error at (.*?)(?: Error |$)/);
            if (match) errors.push('Entry Return: error at ' + match[1]);
        }, error: message => errors.push(message) },
    };
    delete require.cache[runner];
    delete require.cache[bundle];
    require(runner);
    await flush();
    return { app, calls, errors, notes, screen, fixed: list, releaseResources };
}

async function main() {
    const original = console.error;
    const early = [];
    console.error = line => early.push(line);
    try {
        for (const fail of ['import', 'constructor']) {
            global.previewStartup = {
                get OnlineApp() {
                    if (fail === 'import') throw new TypeError('private synthetic input');
                    return class { constructor() { throw new Error('private synthetic input'); } };
                },
                logger: { info() {} },
            };
            assert.throws(() => require(runner));
        }
        assert(early.some(line => line.includes('failed import OnlineApp')));
        assert(early.some(line => line.includes('constructor failed')));
        assert(!early.some(line => line.includes('private synthetic input')));
        console.log('PASS pre-import and constructor tracing, sanitized failures');
    } finally {
        console.error = original;
    }
    const cold = await fixture({ last: tileId, reason: 'ENTRY_POINT' });
    cold.app.emit('entryPointExecute', tileId);
    cold.app.emit('entryPointExecute', 'other');
    cold.app.emit('entryPointExecute', tileId);
    assert.deepStrictEqual(cold.calls, ['start', 'resources']);
    cold.releaseResources();
    await flush();
    cold.app.emit('entryPointExecute', tileId);
    cold.app.emit('initialized');
    await flush();
    assert.deepStrictEqual(cold.calls, ['start', 'resources', 'tile init', 'mapped', 'enabled', 'active', 'ready',
        'visible', 'opened']);
    console.log('PASS cold tap, acknowledgement order, duplicates and mismatched UUID');

    cold.fixed.emit('action', { row: 1 });
    assert.strictEqual(cold.app.saved, 'Adaptive');
    cold.screen.emit('visible', { visible: 1 });
    cold.fixed.emit('focus', { row: 1 });
    await flush();
    assert(cold.calls.some(c => c.startsWith('Fixed ·')));
    assert.strictEqual(cold.app.saved, 'Adaptive');
    cold.screen.emit('visible', { visible: false });
    cold.fixed.emit('action', { row: 1 });
    await flush();
    assert.strictEqual(cold.app.saved, 'Adaptive');
    assert(cold.calls.includes('hidden'));
    assert(cold.calls.includes('inactive'));
    cold.app.emit('entryPointExecute', tileId);
    cold.screen.emit('visible', { visible: true });
    cold.fixed.emit('action', { row: 1 });
    await flush();
    assert.strictEqual(cold.calls.filter(call => call === 'opened').length, 2);
    assert.strictEqual(cold.app.saved, 'Fixed');
    assert(cold.calls.includes('visible'));
    assert.strictEqual(new Set(cold.notes).size, cold.notes.length);
    console.log('PASS visible status, focus preview, Back discard, reopen and press commit');

    const normal = await fixture({ last: 'other' });
    normal.app.emit('entryPointExecute', 'other');
    normal.releaseResources();
    await flush();
    assert.strictEqual(normal.calls[normal.calls.length - 1], 'ready');
    normal.app.emit('entryPointExecute', tileId);
    await flush();
    assert.strictEqual(normal.calls[normal.calls.length - 1], 'opened');
    const recovered = await fixture({ last: tileId, reason: 'ENTRY_POINT' });
    recovered.releaseResources();
    await flush();
    assert.deepStrictEqual(recovered.calls.slice(-2), ['visible', 'opened']);
    console.log('PASS normal startup and cold launch recovered from SDK');

    for (const options of [{ setupError: true }, { missingTile: true }, { duplicate: true }, { badOwner: true }, { missingWidget: true }, { mismatch: true }, { resourceError: true }, { mapError: true }]) {
        const failed = await fixture(options);
        failed.releaseResources();
        await flush();
        failed.app.emit('error', new Error('private synthetic input'));
        failed.app.emit('entryPointExecute', tileId);
        assert.deepStrictEqual(failed.errors, ['Entry Return: error at ' +
            (options.mapError ? 'map tile' : options.setupError ? 'initialize tile' : options.resourceError ? 'update resources' : 'resolve UI'), 'Entry Return: error at SDK event']);
        assert.strictEqual(failed.calls.filter(c => c === 'ready').length, 1);
        assert(!failed.calls.includes('opened') && !failed.app.stopped);
    }
    const retrySetup = await fixture({ resourceError: true });
    retrySetup.app.emit('entryPointExecute', tileId);
    await flush();
    assert(!retrySetup.calls.includes('opened'));
    retrySetup.screen.updateResources = () => Promise.resolve();
    retrySetup.app.emit('changeVisibility', { visible: true });
    await flush();
    assert.strictEqual(retrySetup.calls.filter(c => c === 'opened').length, 1);
    assert.strictEqual(retrySetup.calls.filter(c => c === 'ready').length, 1);
    const unnamed = await fixture({ unnamed: true, last: tileId });
    unnamed.releaseResources();
    await flush();
    assert(unnamed.calls.includes('opened'));
    const missing = await fixture({ missingHost: true });
    await flush();
    assert.deepStrictEqual(missing.calls, ['start', 'ready']);
    assert(!missing.app.stopped);
    missing.app.emit('entryPointExecute', tileId);
    missing.app.emit('changeVisibility', { visible: true });
    missing.app.rhmiApplication = missing.app.host;
    missing.app.emit('changeVisibility', { visible: true });
    missing.app.emit('changeVisibility', { visible: true });
    missing.releaseResources();
    await flush();
    assert.strictEqual(missing.calls.filter(c => c === 'ready').length, 1);
    assert.strictEqual(missing.calls.filter(c => c === 'opened').length, 1);
    const otherId = '11111111-2222-4333-8444-555555555555';
    const dynamic = await fixture({ id: otherId, last: otherId });
    const earlyTap = await fixture({ id: otherId });
    earlyTap.app.emit('entryPointExecute', tileId);
    earlyTap.app.emit('entryPointExecute', otherId);
    earlyTap.releaseResources();
    await flush();
    assert(earlyTap.calls.includes('opened'));
    dynamic.releaseResources();
    await flush();
    assert(dynamic.calls.includes('opened'));
    assert(dynamic.notes.some(n => n.includes('selected unique app entry ' + otherId)));
    console.log('PASS screenless resume, manager UUID and unique ownership');

    let releaseReady;
    let releaseActive;
    const delayed = await fixture({
        reason: 'ENTRY_POINT',
        active: new Promise(resolve => { releaseActive = resolve; }),
        ready: new Promise(resolve => { releaseReady = resolve; }),
    });
    delayed.releaseResources();
    await flush();
    assert.deepStrictEqual(delayed.calls.slice(-2), ['active', 'ready']);
    delayed.app.emit('entryPointExecute', tileId);
    delayed.app.emit('error', new Error('private synthetic input'));
    await flush();
    assert(!delayed.calls.includes('opened'));
    releaseReady();
    await flush();
    assert.deepStrictEqual(delayed.calls.slice(-2), ['visible', 'opened']);
    releaseActive();
    delayed.screen.emit('visible', { visible: true });
    const rhmi = delayed.app.rhmiApplication;
    rhmi.emit('applicationStackChanged', {});
    rhmi.emit('applicationStackChanged', { ROOT_APP: {} });
    rhmi.emit('restoreHmi');
    await flush();
    assert.strictEqual(delayed.calls.filter(call => call.startsWith('Adaptive ·')).length, 2);
    rhmi.emit('applicationStackChanged', { OTHER: {} });
    assert(!delayed.app.active);
    delayed.app.emit('entryPointExecute', tileId);
    assert.strictEqual(delayed.calls.filter(call => call === 'opened').length, 2);
    console.log('PASS pending active, delayed acknowledgement, SDK warning, stack, restore and re-entry');

    const errors = await fixture({ last: tileId, activeError: true, visibleError: true });
    errors.releaseResources();
    await flush();
    assert(errors.calls.includes('opened'));
    assert.deepStrictEqual(errors.errors, ['Entry Return: error at register foreground',
        'Entry Return: error at register visible']);
    const rejected = await fixture({ last: tileId, readyError: true });
    rejected.releaseResources();
    await flush();
    assert.deepStrictEqual(rejected.errors, ['Entry Return: error at acknowledge ready']);
    assert(!rejected.calls.includes('opened'));

    let rejectOpen;
    const late = await fixture({ last: tileId, open: new Promise((resolve, reject) => { rejectOpen = reject; }) });
    late.releaseResources();
    await flush();
    late.screen.emit('visible', { visible: true });
    rejectOpen(new Error('private synthetic input'));
    await flush();
    assert(late.app.active);
    assert.deepStrictEqual(late.errors, ['Entry Return: error at open screen']);

    const slow = await fixture({ noEvent: true, reason: 'ENTRY_POINT' });
    slow.app.emit('entryPointExecute', tileId);
    await new Promise(resolve => setTimeout(resolve, 10100));
    assert(slow.errors.includes('Entry Return: error at SDK initialized event timeout'));
    slow.app.emit('initialized');
    slow.app.emit('initialized');
    slow.releaseResources();
    await flush();
    assert.strictEqual(slow.calls.filter(c => c === 'ready').length, 1);
    assert.strictEqual(slow.calls.filter(c => c === 'opened').length, 1);
    slow.app.emit('shutdown');
    console.log('PASS real 10.1 second SDK delay and recovery');

    const other = await fixture({ reason: 'ENTRY_POINT', last: 'other' });
    other.releaseResources();
    await flush();
    assert(!other.calls.includes('opened'));
    const unrelated = await fixture({ reason: 'ENTRY_POINT' });
    unrelated.app.emit('entryPointExecute', otherId);
    unrelated.releaseResources();
    await flush();
    assert(!unrelated.calls.includes('opened'));
    console.log('PASS unrelated entry rejection');

    // Accelerate the watchdog only for the timeout cases.
    const originalTimer = global.setTimeout;
    global.setTimeout = (fn, ms) => originalTimer(fn, ms === 10000 ? 20 : ms);
    try {
        const silent = await fixture({ noEvent: true });
        const stalled = await fixture({ last: tileId, ready: new Promise(() => {}) });
        stalled.releaseResources();
        const noScreen = await fixture({ last: tileId, active: new Promise(() => {}) });
        noScreen.releaseResources();
        await new Promise(resolve => originalTimer(resolve, 70));
        assert(!silent.app.stopped);
        silent.app.emit('initialized');
        silent.releaseResources();
        await flush();
        assert(silent.calls.includes('ready'));
        assert.deepStrictEqual(silent.errors, ['Entry Return: error at SDK initialized event timeout']);
        assert(stalled.app.stopped && !stalled.calls.includes('opened'));
        assert.deepStrictEqual(stalled.errors, ['Entry Return: error at acknowledge ready']);
        assert(noScreen.errors.includes('Entry Return: error at register foreground timeout'));
        assert(noScreen.errors.includes('Entry Return: error at screen visible timeout'));
        assert.strictEqual(noScreen.calls.filter(call => call === 'opened').length, 1);
        noScreen.app.emit('entryPointExecute', tileId);
        assert.strictEqual(noScreen.calls.filter(call => call === 'opened').length, 2);
        noScreen.app.emit('shutdown');
    } finally {
        global.setTimeout = originalTimer;
    }
    console.log('PASS missing RHMI, status and readiness failures, bounded timeouts and manual retry');

    const retry = await fixture({ openError: true });
    retry.releaseResources();
    await flush();
    retry.app.emit('entryPointExecute', tileId);
    await flush();
    retry.app.emit('entryPointExecute', tileId);
    await flush();
    assert.strictEqual(retry.calls.filter(call => call === 'opened').length, 2);
    assert.deepStrictEqual(retry.errors, ['Entry Return: error at open screen']);
    const stopped = await fixture({ last: tileId });
    stopped.app.emit('shutdown');
    stopped.releaseResources();
    await flush();
    assert(!stopped.calls.includes('ready') && !stopped.calls.includes('opened'));
    assert.strictEqual(stopped.calls.filter(c => c === 'destroy').length, 1);
    stopped.app.emit('entryPointExecute', tileId);
    const restarted = await fixture({ reason: 'ENTRY_POINT' });
    restarted.releaseResources();
    await flush();
    assert(restarted.calls.includes('opened'));
    restarted.app.emit('entryPointExecute', tileId);
    await flush();
    assert.strictEqual(restarted.calls.filter(c => c === 'opened').length, 1);
    const log = fs.readFileSync('deano_entry_return_preview.log', 'utf8');
    assert(log.includes('bundle entry') && log.includes('ready acknowledged'));
    assert(!log.includes('private synthetic input') && log.trim().split('\n').length <= 64);
    console.log('PASS local trace, shutdown and fresh launch without cached UUID');
    console.log('PASS setup failures, sanitized errors, open retry and shutdown');
}

main().catch(error => { console.error(error); process.exitCode = 1; });