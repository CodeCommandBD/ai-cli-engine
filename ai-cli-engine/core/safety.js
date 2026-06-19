const path = require('path');
const fs = require('fs');

function isSafePath(base, target) {
  const resolvedBase = path.resolve(base);
  const resolvedTarget = path.resolve(target);
  return resolvedTarget.startsWith(resolvedBase);
}

function sanitizeCommand(cmd) {
  // Basic sanitation: disallow dangerous shell characters
  const forbidden = ['&&', ';', '|', '`', '$('];
  for (const f of forbidden) {
    if (cmd.includes(f)) return null;
  }
  return cmd;
}

module.exports = { isSafePath, sanitizeCommand };
