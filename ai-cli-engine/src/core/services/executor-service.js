// Enhanced executor service helpers
const path = require('path');
const memoryService = require('./memory-service');

function now() {
	return Date.now();
}

function structuredLog(objOrEvent, data) {
	try {
		let out;
		if (typeof objOrEvent === 'string') {
			out = Object.assign({ event: objOrEvent, ts: new Date().toISOString() }, data || {});
		} else {
			out = Object.assign({ ts: new Date().toISOString() }, objOrEvent || {});
		}
		// emit to stdout for visibility
		try { console.log(JSON.stringify(out)); } catch (e) {}
		// persist a short record to .memory for diagnostics
		try {
			const file = memoryService.memoryPath('executor-events.jsonl');
			memoryService.appendLine(file, JSON.stringify(out));
		} catch (e) {}
		return out;
	} catch (e) {
		try { console.log(JSON.stringify({ event: 'structuredLog.error', error: String(e) })); } catch (e2) {}
		return null;
	}
}

function recordEvent(eventObj) {
	try {
		const out = Object.assign({ ts: new Date().toISOString() }, eventObj || {});
		const file = memoryService.memoryPath('executor-records.jsonl');
		memoryService.appendLine(file, JSON.stringify(out));
		return true;
	} catch (e) {
		structuredLog('executor.record.error', { error: String(e) });
		return false;
	}
}

module.exports = { now, structuredLog, recordEvent };