# School Management System

An offline web app for an elementary school: enrollment, sections, class lists, attendance, grades, billing and reports. It runs on one main computer. Other computers on the school network open it in a browser.

## Run it

Needs [Node.js](https://nodejs.org) 22.13 or newer. There is nothing else to install.

```
npm start
```

Then open http://localhost:4321. Or double-click **Start School System** (`.command` on Mac, `.bat` on Windows).

Records are saved in `data/school.db` when started by double-click, and in `app/data/school.db` when started with `npm start`. Set `SCHOOL_DATA` to use another folder.

## Never upload records

The `data` folder has private information about children and families. `.gitignore` keeps it out of GitHub. Do not remove that rule, and do not add backups or real records to this repository.

## Project layout

| Folder | What is inside |
|---|---|
| `app/server` | Server, database, permissions, billing, grading and attendance |
| `app/public` | The screens (plain HTML, CSS and JavaScript, no build step) |
| `tests` | Automatic tests |

- `core.js` has the database tables. `access.js` has the roles and permissions. `api.js` has every action and its permission.
- To change the database, add an upgrade step in `core.js` like `addAttendance()`, so existing schools keep their records.

## Making a change

1. Edit the files and restart the app.
2. Raise the version in **both** `app/version.json` and `package.json`, and add a line to `CHANGELOG.md`.
3. Run `npm test`. It needs the full history, so do not use a shallow clone.
4. Commit and push to the main branch.

**Pushing a higher version to the main branch installs it at every school that uses this address, usually within 10 minutes.** A push without a higher version in `app/version.json` changes nothing for them. Protect the GitHub account with two-step verification.

## How updates work

`app/server/updates.js` checks the newest commit every 10 minutes. If the version is higher, it downloads the project, takes only the `app` folder, starts it on a copy of the records, saves a backup, replaces `app` and restarts. `app/server/server.js` is the small starter that restarts the system, and it goes back to the previous version if the new one crashes. A copy with a `.git` folder never updates itself.
