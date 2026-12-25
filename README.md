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
2. Run `npm test`. It needs the `v1.0.0` tag, which a normal clone includes.
3. Add a line to `CHANGELOG.md` and raise the version in `package.json`.
4. Commit and push.

## Updating a school's computer

Close the system, replace only the `app` folder, and start it again. Keep the `data` folder.
