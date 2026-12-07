# Submit Siyam's V11 UI to GitHub

Target repository:

```text
https://github.com/Anirban2006-official/TeleOrbit_FULLSYS
```

Target branch:

```text
Siyam_UI
```

## Recommended safe method (fresh clone)

This keeps the `.git` directory and the branch connection correct, and avoids pushing this ZIP as an unrelated repository.

1. Extract `TeleOrbit_V11_GCS.zip` to a temporary folder.
2. Open Command Prompt or PowerShell in the folder where you want your Git working copy.
3. Clone the existing branch:

```bat
git clone --branch Siyam_UI --single-branch https://github.com/Anirban2006-official/TeleOrbit_FULLSYS.git TeleOrbit_Siyam_UI
```

4. Copy the **contents** of the extracted `TeleOrbit_V11_GCS` folder into `TeleOrbit_Siyam_UI`. Allow overwrite when Windows asks. Do **not** copy a `.git` folder from the ZIP; this package intentionally does not contain one.
5. Open a terminal inside `TeleOrbit_Siyam_UI` and check the branch:

```bat
git branch --show-current
git status
```

The first command should print `Siyam_UI`.

6. Stage and commit:

```bat
git add .
git status
git commit -m "Integrate Siyam V11 ground station interface"
```

7. Push only your branch:

```bat
git push origin Siyam_UI
```

GitHub may open a browser asking you to sign in or authorize Git. Use your own GitHub account. Never put a GitHub password or personal access token into a source file or commit.

## Open a Pull Request

After the push, open the repository on GitHub. GitHub should offer **Compare & pull request** for `Siyam_UI`. Set:

- **Base:** `main`
- **Compare:** `Siyam_UI`
- **Title:** `Integrate Siyam V11 Ground Station UI`

In the PR description, briefly explain that the React frontend now follows the V11 layout and uses the existing FastAPI telemetry backend. Ask your guide/team lead to review it before merging.

## Before pushing

Run the app locally first:

```bat
launch_gcs.bat
```

Then test the simulator and confirm that the header status, telemetry readouts, charts, track, packet table, event list, Excel/CSV/raw-log exports, and session replay work. Stop the simulator and verify that `data\sessions\<session-id>\telemetry.xlsx` is created and opens with `Telemetry` and `Info` sheets.

Check what will be committed:

```bat
git status --short
```

Do not commit `.venv/`, `frontend/node_modules/`, runtime telemetry sessions, real credentials, or private Wi-Fi keys. The supplied `.gitignore` excludes the local environment, packages, build output, logs, and session data. Every clone stores its telemetry and WebM videos locally in its own `data/sessions/` folder; GitHub receives the application code, not those runtime recordings. Sharing everyone's sessions requires a separately hosted shared storage/backend.

## If you already have a local clone

Do not blindly overwrite a folder containing uncommitted teammate work. First run `git status` and make a backup or commit your current work. Then switch to the branch:

```bat
git fetch origin
git switch Siyam_UI
git pull --ff-only origin Siyam_UI
```

Copy the package contents over that working tree, review `git diff`, then use the `git add`, `git commit`, and `git push` commands above.
