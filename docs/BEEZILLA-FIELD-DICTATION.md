# Dictation in a draft field

Click **Speak** on a marked field, allow the browser microphone if asked, then click **Stop & fill**. This sends one bounded clip to BeeZilla's existing speech-to-text endpoint. It does not start a Talk session, ask an agent to answer, or press Create, Run, Save, Go, or Send. Review the inserted draft first. Type normally if microphone permission or the browser recording format is unavailable. A separate Talk microphone must be paused first.

This pass opts in the independently reviewed Sketch prompts, Studio’s local draft controls and embedded chat, recipe brief, selected agent/colony drafts, Brain folder name, animation frame description, and optional follow-up reply. Existing Talk, settings mic checks and any dedicated Speak controls keep their own controls. The tool does not bind to credentials, the Talk composer, or fields marked read only.

To add a field, set `data-bz-dictate="an accessible field name"` **only after checking what typing and the input event do**. The field must remain local up to an explicit user action. Do not mark autosaved Orchestrate/board-node fields, automatically saved Sketch overlay captions, credentials, or fields that immediately trigger work. Use explicit draft/commit boundaries before migrating those. Dictation deliberately does not simulate Enter, change events, submits or action-button presses.

For a route, call the optional `BeeZillaFieldDictation.scan(container)` after adding a marked field if its Speak button should be visible before focus. A page change or hidden tab discards a recording still in progress. A disconnected, hidden, or no-longer-editable field will not receive a late transcription.
