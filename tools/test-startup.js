'use strict';

const assert = require('assert');
const EventEmitter = require('events');
const path = require('path');
const runner = process.argv[2];
const bundle = path.join(path.dirname(runner), 'app.js');
const tileId = '63951d22-ffd9-4afd-a10e-758e4e25ce82';
const flush = () => new Promise(resolve => setImmediate(resolve));

async function fixture(options) {
    const calls = [];
    const errors = [];
    const notes = [];
    let releaseResources;
    const resources = new Promise(resolve => { releaseResources = resolve; });
    const screen = new EventEmitter();
    const adaptive = new EventEmitter();
    const fixed = new EventEmitter();
    screen.updateResources = () => { calls.push('resources'); return resources; };
    const tile = {
        getDescription: () => ({ uuid: tileId }),
        async init() {
            calls.push('tile init');
            if (options.setupError) throw new Error('private synthetic input');
        },
        async setAvailability(mode) { assert.strictEqual(mode, 'ENABLED'); calls.push('enabled'); },
    };
    const cells = {
        EntryReturnPreview: screen, EntryReturnAdaptive: adaptive, EntryReturnFixed: fixed,
        EntryReturnStatus: { async setValue(row, field, text, type) {
            assert.deepStrictEqual([row, field, type], [0, 'Text', 'Text']);
            calls.push(text);
        } },
    };
    let app;
    class MockOnlineApp extends EventEmitter {
        constructor() {
            super();
            app = this;
            this.rhmiApplication = options.missingHost ? null : {
                getByName: name => cells[name],
                async mapEntryState(id, state) {
                    assert.strictEqual(id, tileId);
                    assert.strictEqual(state, screen);
                    calls.push('mapped');
                },
                async openEntryState(id) {
                    assert.strictEqual(id, tileId);
                    calls.push('opened');
                    if (options.openError && calls.filter(call => call === 'opened').length === 1) {
                        throw new Error('private synthetic input');
                    }
                },
            };
        }
        async start() { calls.push('start'); this.emit('initialized'); }
        getEntryPoints() { return options.missingTile ? [] : [tile]; }
        getVisibilityData() { return { reason: options.reason }; }
        getLastExecutedEntryPointUuid() { return options.last; }
        async registerActive() { calls.push('active'); }
        async initialized() { calls.push('ready'); }
        async registerHmiVisible() { calls.push('visible'); }
        async unregisterHmiVisible() { calls.push('hidden'); }
        async registerInactive() { calls.push('inactive'); }
    }
    global.previewStartup = {
        OnlineApp: MockOnlineApp,
        logger: { info: note => notes.push(note), error: message => errors.push(message) },
    };
    delete require.cache[runner];
    delete require.cache[bundle];
    require(runner);
    await flush();
    return { app, calls, errors, notes, screen, fixed, adaptive, releaseResources };
}

async function main() {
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
    assert.deepStrictEqual(cold.calls, ['start', 'resources', 'tile init', 'mapped', 'enabled',
        'active', 'ready', 'opened']);
    console.log('PASS cold tap, acknowledgement order, duplicates and mismatched UUID');

    cold.fixed.emit('action');
    assert.strictEqual(cold.app.saved, 'Adaptive');
    cold.screen.emit('visible', { visible: 1 });
    cold.fixed.emit('focus', { value: 1 });
    await flush();
    assert(cold.calls.includes('Saved: Adaptive  |  Preview: Fixed'));
    cold.screen.emit('visible', { visible: false });
    cold.fixed.emit('action');
    await flush();
    assert.strictEqual(cold.app.saved, 'Adaptive');
    assert(cold.calls.includes('hidden'));
    assert(cold.calls.includes('inactive'));
    cold.app.emit('entryPointExecute', tileId);
    cold.screen.emit('visible', { visible: true });
    cold.fixed.emit('action');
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
    assert.deepStrictEqual(recovered.calls.slice(-3), ['active', 'ready', 'opened']);
    console.log('PASS normal startup and cold launch recovered from SDK');

    for (const options of [{ setupError: true }, { missingHost: true }, { missingTile: true }]) {
        const failed = await fixture(options);
        failed.releaseResources();
        await flush();
        failed.app.emit('error', new Error('private synthetic input'));
        failed.app.emit('entryPointExecute', tileId);
        assert.deepStrictEqual(failed.errors, ['Entry Return: first error at ' +
            (options.setupError ? 'initialize tile' : 'resolve UI')]);
        assert(!failed.calls.includes('ready') && !failed.calls.includes('opened'));
    }
    const retry = await fixture({ openError: true });
    retry.releaseResources();
    await flush();
    retry.app.emit('entryPointExecute', tileId);
    await flush();
    retry.app.emit('entryPointExecute', tileId);
    await flush();
    assert.strictEqual(retry.calls.filter(call => call === 'opened').length, 2);
    assert.deepStrictEqual(retry.errors, ['Entry Return: first error at open screen']);
    const stopped = await fixture({ last: tileId });
    stopped.app.emit('shutdown');
    stopped.releaseResources();
    await flush();
    assert(!stopped.calls.includes('ready') && !stopped.calls.includes('opened'));
    console.log('PASS setup failures, sanitized first error, open retry and shutdown');
}

main().catch(error => { console.error(error); process.exitCode = 1; });

