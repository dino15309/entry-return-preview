'use strict';

// Use the actual Store linker with a tiny synthetic donor. Never ship the
// linked output: this tests file layout and parsability, not BMW runtime APIs.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const [store, app, out] = process.argv.slice(2).map(p => path.resolve(p));
const link = require(path.join(store, 'oap_link.js'));
const m = link.readManifest(app);
const artifact = path.join(out, m.id + '@' + m.version + '.src.tgz');

const donor = path.join(out, 'synthetic-sdk.js');
fs.writeFileSync(donor,
    '(function(){function r(modules,cache,entries){' +
    'function load(id){if(!cache[id]){var pair=modules[id];var mod=cache[id]={exports:{}};' +
    'pair[0](function(name){return name==="fs"?require("fs"):load(pair[1][name]);},mod,mod.exports);}' +
    'return cache[id].exports;}entries.forEach(load);return load;}return r})()(' +
    '{1:[function(){},{"oap-sdk/src/core/OnlineApp.js":2,"oap-sdk/src/logging/logging":3}],' +
    '2:[function(require,module){module.exports=global.previewStartup.OnlineApp;},{}],' +
    '3:[function(require,module){module.exports.getSDKLogger=function(){return global.previewStartup.logger;};},{}]' +
    '},{},[1]);\n');
link.packSource(app, artifact);
link.packSource(app, path.join(out, 'second.src.tgz'));
if (!fs.readFileSync(artifact).equals(fs.readFileSync(path.join(out, 'second.src.tgz')))) {
    throw new Error('Source package is not reproducible');
}
const linked = path.join(out, 'NEVER-INSTALL-synthetic.tgz');
link.build(app, linked, {
    donors: [donor],
    epoch: 1,
});
console.log('Store linker and packer passed with synthetic donor: ' + path.basename(artifact));
if (m.sdk.indexOf('oap-sdk/src/logging/logging') !== -1) {
    const testRoot = fs.mkdtempSync(path.join(out, 'startup-'));
    const js = path.join(testRoot, 'javascript');
    fs.mkdirSync(js);
    const files = link.untar(require('zlib').gunzipSync(fs.readFileSync(linked)));
    for (const name of ['runner.js', 'app.js']) {
        const member = files.find(file => file.name === 'javascript/' + name);
        fs.writeFileSync(path.join(js, name), member.data);
    }
    execFileSync(process.execPath, [path.join(__dirname, 'test-startup.js'), path.join(js, 'runner.js')],
        { cwd: testRoot, stdio: 'inherit' });
}