# My day

The caller's own day across every workspace they are a member of: overdue tasks, tasks due today,
other tasks in Doing, and recent reminders. Nothing is stored for it.

| File | What it does |
| --- | --- |
| `src/routes/myDayRoutes.ts` | `GET /api/my-day` and `GET /api/my-day/:section` |
| `src/services/myDayService.ts` | the sections and the reminders |
| `src/services/taskService.ts` | `listMyTasksAcross`, `myTasksById` |
| `src/services/accessService.ts` | `loadAllAccesses`: the caller's access in each workspace |
| `src/validators/myDayValidator.ts` | the date, the cursor and the section |
| `tests/myDay.test.ts` | the rules below |

## What is in it

"My tasks" is `myTasksWhere`, as on the dashboard: assigned to the caller, or created by them and
assigned to nobody. Every workspace keeps its own access rules, and a note the caller can't read
stays hidden (`noteHidden`). Memberships are read on each request, so a workspace the caller has
left is gone at once.

| Section | Open tasks |
| --- | --- |
| `overdue` | due before today |
| `today` | due today |
| `doing` | in Doing, and in neither section above |

Each is `{ tasks, total, nextCursor }`, 20 at a time, by due date (none last), then by priority,
then oldest first.
`GET /api/my-day/:section?cursor=` gives the next ones. Each task also has its `workspace`
(`id`, `name`, `personal`).

`reminders`: the 10 latest `TASK_DUE_SOON` notifications of the last 7 days, one per task, only
while the task is open, still assigned to the caller and due on the date of the reminder. Reading
them doesn't mark them as read.

## The date

`today` is the date on the caller's device. It must be a real `YYYY-MM-DD` date within one day of
the server's UTC date (the widest gap between time zones); anything else is a 400, and so are
unknown or repeated parameters. Without it the server's UTC date is used. `date` in the answer is
the day it is about.
