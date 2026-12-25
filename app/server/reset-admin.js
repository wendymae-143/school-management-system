'use strict';
// For when the Admin forgot the password. Must be run on the computer where the system is installed.
const C = require('./core'); const A = require('./access');
const list = C.all("SELECT * FROM users WHERE role='admin'");
if (!list.length) console.log('\nThe system has not been set up yet.\n');
else {
  const password = require('node:crypto').randomBytes(5).toString('hex');
  C.update('users', list[0].id, { ...A.makePassword(password), must_change: 1, status: 'active' });
  C.run('DELETE FROM sessions WHERE user_id=?', list[0].id); C.log(null, 'Admin password was reset from the main computer');
  console.log(`\n  Username:            ${list[0].username}\n  Temporary password:  ${password}\n\n  Log in with these. You will be asked to choose a new password.\n`);
}
