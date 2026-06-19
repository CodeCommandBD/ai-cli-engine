"use strict";

const ObservationHook = require('./ObservationHook');

const _default = new ObservationHook();

function create(opts) { return new ObservationHook(opts); }
function getInstance() { return _default; }

module.exports = { ObservationHook, default: _default, create, getInstance };
