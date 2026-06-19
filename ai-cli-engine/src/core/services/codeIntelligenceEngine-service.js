// Minimal CommonJS code intelligence helpers
// Exports: ensureNode(node), makeId(root, file, name)

function ensureNode(node) {
	try {
		if (!node) return { valid: false, node: null, reason: 'no node provided' };
		if (typeof node !== 'object') return { valid: false, node, reason: 'node is not an object' };
		const ok = !!(node.id || node.name || node.type);
		return { valid: ok, node, reason: ok ? null : 'missing id/name/type' };
	} catch (e) {
		return { valid: false, node: node || null, reason: String(e) };
	}
}

function makeId(root, file, name) {
	try {
		const rel = file ? file.replace(/\\/g, '/') : 'unknown';
		return `${rel}::${name}`;
	} catch (e) {
		return `unknown::${name}`;
	}
}

module.exports = { ensureNode, makeId };