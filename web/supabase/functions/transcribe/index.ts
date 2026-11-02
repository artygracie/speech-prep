// Retired: the Node rehearsal worker owns transcription, alignment and fenced persistence.
// Deploy this tombstone before the new application. It intentionally does not accept
// credentials or forward recording requests. Old saved sessions can be re-enqueued
// through the owner-authorized /api/sessions/process endpoint.
Deno.serve(() => new Response("Transcription moved to the rehearsal worker.", { status: 410 }));
