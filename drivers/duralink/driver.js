'use strict';

const Homey = require('homey');

class DuraLinkDriver extends Homey.Driver {
  async onPairListDevices() {
    return [{
      name: 'DuraLink PLP-REM-350',
      data: { id: `duralink-${Date.now()}` },
      settings: {
        host: '192.168.1.50',
        port: 8899,
        line_ending: 'none',
        timeout_ms: 2500
      }
    }];
  }
}

module.exports = DuraLinkDriver;
