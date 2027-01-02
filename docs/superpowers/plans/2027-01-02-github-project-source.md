# Implementation plan
1. Extend the common board reader: identity, project discovery, schema, exact cards, numbers/dates, freshness and guarded mutations.
2. Add source admission and source settings, fail closed, integrate every manual action with Todo rather than a queue bypass.
3. Expose board data in state and UI: project picker, mapped columns, Mine, updates, drag/drop and keyboard controls, sync errors.
4. Add evidence-driven transitions and progress/PR linkage; gap creation is unplanned backlog only.
5. Test pure policies, fake GitHub transport mutation/readback, scheduler admission, manual actions, demo desktop and mobile, all existing checks. Publish public changes without account-specific credentials/config; separately verify live installation.
