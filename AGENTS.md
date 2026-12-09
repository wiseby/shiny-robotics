# Development workflow

- Inspect the current branch and working tree before changing files. Preserve existing user changes.
- Work in the existing local checkout on one feature branch at a time. Always branch from up-to-date `main` and report existing feature branches with commits outside `main`.
- Name branches by the type of work, using prefixes such as `feature/`, `fix/`, or `release/`.
- Implement one agreed task at a time. Discuss significant architectural decisions before implementation.
- Run relevant checks and leave the changes uncommitted for local review. Get explicit approval before committing, pushing, merging, or proceeding to the next implementation task.
- Keep a versioned feature history in the repository. Add a milestone document under `docs/<release>/` for each agreed feature, covering the design decisions, shipped behavior, scope, and acceptance checks. Update it when implementation differs from the plan.
