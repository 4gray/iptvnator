'use strict';
// webOS 4.x uses Node 0.12.2. The provider server still needs Node 8;
// pair via the narrow native command without loading the modern bundle.
var fs = require('fs');
var path = require('path');
var name = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).name;
if (Number(process.versions.node.split('.')[0]) >= 8) {
    require('./main.js');
} else {
    var Service = require('webos-service');
    var service = new Service(name);
    require('./native-pairing.cjs').registerNativePairing(service, name.slice(0, -8));
    require('./native-library.cjs').registerNativeLibrary(service, name.slice(0, -8));
    require('./native-access.cjs').registerNativeAccess(service, name.slice(0, -8));
    service.register('start', function (message) {
        message.respond({returnValue: false, errorText: 'Provider service requires webOS 5 or newer. Use a home server for provider requests.'});
    });
}
