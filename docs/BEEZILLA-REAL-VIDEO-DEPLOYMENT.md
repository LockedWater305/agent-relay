# Enable footage generation in BeeZilla

Real footage and narrated video recipes are separate services. BeeZilla accepts
up to 1,500 characters for both and forwards the full brief. For example,
“Make a video of a squirrel running up a tree … no infographic” uses footage.

The external explainer kit must also accept nonempty topics up to 1,500 characters
in `POST /jobs` and carry them through to its script writer. Deploy the external
renderer change before verifying long explainers on a host still running the old
8–200 character constraint. A legacy rejection is reported as a renderer upgrade,
not retried with a clipped or summarized brief.

On the BeeZilla server (not in frontend variables), set `BZ_CLIP_KEY` to the
approved video-provider credential in the hosting secret manager. With the official
OpenRouter service, select `BZ_CLIP_BASE_URL=https://openrouter.ai/api/v1`,
`BZ_CLIP_API=openrouter`, and an available `BZ_CLIP_MODEL`. Existing Nous chat
configuration stays unchanged. An already configured OpenRouter chat can reuse its
key only at the same official OpenRouter endpoint. Do not repurpose other keys,
paste secrets into a chat, or turn off Lockdown to make a test pass.

1. Deploy the revised code and restart the intended BeeZilla service.
2. With a signed-in test account, check `GET /api/buzzy/video` reports
   `realVideo: true` and `realVideoMaxChars: 1500`. This checks configuration,
   not provider credit or successful delivery.
3. Once an external test render is approved, use Talk to request one short clip
   with a 250+ character description. Verify that a footage job, not a recipe,
   is started, then check its playback and Library entry.
4. Leave the daily cap in place. If authentication or credit fails, repair the
   provider account instead of retrying chargeable requests.
