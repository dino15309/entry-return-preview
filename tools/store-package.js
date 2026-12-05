'use strict';

// Use the actual Store linker with a tiny synthetic donor. Never ship the
// linked output: this tests file layout and parsability, not BMW runtime APIs.
const fs = require('fs');
const path = require('path');
const [store, app, out] = process.argv.slice(2).map(p => path.resolve(p));
const link = require(path.join(store, 'oap_link.js'));
const m = link.readManifest(app);
const artifact = path.join(out, m.id + '@' + m.version + '.src.tgz');

const donor = path.join(out, 'synthetic-sdk.js');
fs.writeFileSync(donor,
    '(function(){function r(){return null;}return r})()(' +
    '{1:[function(require,module,exports){},' +
    '{"oap-sdk/src/core/OnlineApp.js":2}],2:[function(require,module,exports){' +
    'module.exports=function(){};},{}]},{},[1]);\n');
link.packSource(app, artifact);
link.packSource(app, path.join(out, 'second.src.tgz'));
if (!fs.readFileSync(artifact).equals(fs.readFileSync(path.join(out, 'second.src.tgz')))) {
    throw new Error('Source package is not reproducible');
}
link.build(app, path.join(out, 'NEVER-INSTALL-synthetic.tgz'), {
    donors: [donor],
    epoch: 1,
});
console.log('Store linker and packer passed with synthetic donor: ' + path.basename(artifact));
