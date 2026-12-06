<script lang="ts">
  import { onMount } from "svelte";
  import type { CapsuleEvent, ProjectRecord, ReplayMode, ReplaySummary, SessionRecord } from "@capsule/core";
  import { EngineClient } from "./lib/engine-client";

  type Screen = "home" | "project" | "recording" | "inspector" | "replay" | "comparison" | "settings";

  let activeScreen = $state<Screen>("home");
  let engineUrl = $state("http://127.0.0.1:47800");
  let engineToken = $state("");
  let connected = $state(false);
  let errorMsg = $state<string | null>(null);
  let loading = $state(false);

  let projects = $state<ProjectRecord[]>([]);
  let sessions = $state<SessionRecord[]>([]);
  let selectedProject = $state<ProjectRecord | null>(null);
  let selectedSession = $state<SessionRecord | null>(null);
  let sessionEvents = $state<CapsuleEvent[]>([]);
  let selectedEvent = $state<CapsuleEvent | null>(null);

  // Inspector filters
  let eventSearch = $state("");
  let eventTypeFilter = $state<"all" | "http.request" | "http.response" | "http.error">("all");

  // Recording state
  let newSessionName = $state("");
  let newProjectName = $state("");
  let newProjectPath = $state("");
  let importPath = $state("");

  // Replay state
  let replayMode = $state<ReplayMode>("strict");
  let replaySpeed = $state(1);
  let lastReplay = $state<{
    replayRunId: string;
    sessionId: string;
    mode: ReplayMode;
    status: string;
    summary: ReplaySummary;
    items: Array<{
      sequence: number;
      outcome: string;
      originalEventId?: string;
      method: string;
      url: string;
      status?: number;
      reason?: string;
    }>;
  } | null>(null);

  // Settings
  let defaultReplayMode = $state<ReplayMode>("strict");
  let maxCaptureMb = $state(5);

  const client = new EngineClient({ baseUrl: "http://127.0.0.1:47800", token: "" });
  let wsConnection: WebSocket | undefined;

  let activeRecording = $derived(sessions.find((s) => s.status === "RECORDING") ?? null);
  let importedSessions = $derived(
    sessions.filter((s) => Boolean((s.metadata as Record<string, unknown>)?.importedFrom))
  );

  let filteredEvents = $derived(
    sessionEvents.filter((evt) => {
      if (eventTypeFilter !== "all" && evt.type !== eventTypeFilter) return false;
      if (eventSearch.trim()) {
        const q = eventSearch.toLowerCase();
        return JSON.stringify(evt).toLowerCase().includes(q);
      }
      return true;
    })
  );

  async function connectAndRefresh() {
    loading = true;
    errorMsg = null;
    client.updateConfig({ baseUrl: engineUrl.trim(), token: engineToken.trim() });
    try {
      await client.health();
      connected = true;
      await refreshAll();
      wsConnection?.close();
      wsConnection = client.connectWebSocket(() => {
        void refreshAll();
        if (selectedSession) {
          void client.listEvents(selectedSession.id).then((evts) => {
            sessionEvents = evts;
          });
        }
      });
    } catch (err) {
      connected = false;
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      loading = false;
    }
  }

  async function refreshAll() {
    if (!connected) return;
    const [p, s] = await Promise.all([client.listProjects(), client.listSessions()]);
    projects = p;
    sessions = s;
    if (!selectedProject && p.length > 0) {
      selectedProject = p[0] ?? null;
    }
  }

  async function openSessionInspector(session: SessionRecord) {
    selectedSession = session;
    selectedEvent = null;
    activeScreen = "inspector";
    try {
      sessionEvents = await client.listEvents(session.id);
      selectedEvent = sessionEvents[0] ?? null;
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleStartRecording() {
    if (!selectedProject || !newSessionName.trim()) return;
    errorMsg = null;
    try {
      await client.startSession(selectedProject.id, newSessionName.trim());
      newSessionName = "";
      await refreshAll();
      activeScreen = "recording";
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleStopRecording() {
    if (!activeRecording) return;
    errorMsg = null;
    try {
      const stopped = await client.stopSession(activeRecording.id);
      await refreshAll();
      await openSessionInspector(stopped);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleCreateProject() {
    if (!newProjectName.trim() || !newProjectPath.trim()) return;
    errorMsg = null;
    try {
      selectedProject = await client.createProject(newProjectName.trim(), newProjectPath.trim());
      newProjectName = "";
      newProjectPath = "";
      await refreshAll();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleImport() {
    if (!importPath.trim()) return;
    errorMsg = null;
    try {
      const res = await client.importArchive(importPath.trim());
      importPath = "";
      await refreshAll();
      await openSessionInspector(res.session);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  async function handleRunReplay() {
    if (!selectedSession) return;
    errorMsg = null;
    try {
      const res = await client.startReplay(selectedSession.id, replayMode, replaySpeed);
      lastReplay = res.report;
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  function copyJson(value: unknown) {
    void navigator.clipboard.writeText(JSON.stringify(value, null, 2));
  }

  onMount(() => {
    const savedUrl = localStorage.getItem("capsule_engine_url");
    const savedToken = localStorage.getItem("capsule_engine_token");
    if (savedUrl) engineUrl = savedUrl;
    if (savedToken) engineToken = savedToken;

    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void (async () => {
        try {
          const { invoke } = await import("@tauri-apps/api/core");
          const dataDir = await invoke<string>("get_default_data_dir");
          const info = await invoke<{ host: string; port: number; token: string } | null>(
            "discover_local_engine",
            { dataDir }
          );
          if (info) {
            engineUrl = `http://${info.host}:${info.port}`;
            engineToken = info.token;
            await connectAndRefresh();
          }
        } catch {
          // Fall back to manual settings if Tauri engine discovery is unavailable
        }
      })();
    } else if (savedToken) {
      void connectAndRefresh();
    }

    return () => {
      wsConnection?.close();
    };
  });
</script>

<div class="flex h-screen w-screen flex-col bg-[#0b0d10] text-[13px] text-[#e6edf3]">
  <!-- Top Bar -->
  <header class="flex h-11 shrink-0 items-center justify-between border-b border-[#242a33] bg-[#111418] px-4">
    <div class="flex items-center gap-3">
      <span class="font-mono text-xs font-bold tracking-widest text-[#e6edf3]">CAPSULE</span>
      <span class="rounded border border-[#242a33] bg-[#161a20] px-1.5 py-0.5 font-mono text-[11px] text-[#8b949e]">
        {connected ? "ENGINE CONNECTED" : "DISCONNECTED"}
      </span>
      {#if activeRecording}
        <button
          onclick={() => (activeScreen = "recording")}
          class="flex items-center gap-1.5 rounded border border-red-500/40 bg-red-950/60 px-2 py-0.5 font-mono text-[11px] font-semibold text-red-300"
        >
          <span class="h-2 w-2 rounded-full bg-red-500"></span>
          RECORDING: {activeRecording.name}
        </button>
      {/if}
    </div>
    <div class="flex items-center gap-2">
      <button
        onclick={() => (activeScreen = "settings")}
        class="rounded border border-[#242a33] bg-[#161a20] px-2.5 py-1 text-xs text-[#c9d1d9] hover:border-[#3b4452]"
      >
        Settings
      </button>
    </div>
  </header>

  <div class="flex min-h-0 flex-1">
    <!-- Sidebar -->
    <aside class="flex w-56 shrink-0 flex-col border-r border-[#242a33] bg-[#111418] p-3">
      <div class="mb-4">
        <div class="mb-1.5 px-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#8b949e]">
          Navigation
        </div>
        <nav class="flex flex-col gap-0.5">
          {#each [
            ["home", "Home"],
            ["recording", "Recording"],
            ["inspector", "Session Inspector"],
            ["replay", "Replay"],
            ["comparison", "Replay Comparison"],
            ["settings", "Settings"]
          ] as [id, label]}
            <button
              onclick={() => (activeScreen = id as Screen)}
              class="rounded px-2.5 py-1.5 text-left text-xs {activeScreen === id
                ? 'bg-[#1f2630] font-medium text-white'
                : 'text-[#8b949e] hover:bg-[#161a20] hover:text-[#e6edf3]'}"
            >
              {label}
            </button>
          {/each}
        </nav>
      </div>

      <div class="mb-4">
        <div class="mb-1.5 px-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#8b949e]">
          Projects ({projects.length})
        </div>
        <div class="flex flex-col gap-0.5">
          {#each projects as proj}
            <button
              onclick={() => {
                selectedProject = proj;
                activeScreen = "project";
              }}
              class="truncate rounded px-2.5 py-1 text-left text-xs {selectedProject?.id === proj.id && activeScreen === 'project'
                ? 'bg-[#1f2630] text-white'
                : 'text-[#8b949e] hover:bg-[#161a20] hover:text-[#e6edf3]'}"
            >
              {proj.name}
            </button>
          {/each}
        </div>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto">
        <div class="mb-1.5 px-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#8b949e]">
          Recent Sessions ({sessions.length})
        </div>
        <div class="flex flex-col gap-0.5">
          {#each sessions.slice(0, 12) as sess}
            <button
              onclick={() => void openSessionInspector(sess)}
              class="flex items-center justify-between rounded px-2.5 py-1 text-left text-xs {selectedSession?.id === sess.id && activeScreen === 'inspector'
                ? 'bg-[#1f2630] text-white'
                : 'text-[#8b949e] hover:bg-[#161a20] hover:text-[#e6edf3]'}"
            >
              <span class="truncate">{sess.name}</span>
              <span class="ml-1 font-mono text-[10px] text-[#6e7681]">{sess.eventCount}</span>
            </button>
          {/each}
        </div>
      </div>
    </aside>

    <!-- Main Workspace -->
    <main class="min-w-0 flex-1 overflow-y-auto p-5">
      {#if errorMsg}
        <div class="mb-4 flex items-center justify-between border border-red-500/40 bg-red-950/40 px-3 py-2 text-xs text-red-200">
          <span class="font-mono">{errorMsg}</span>
          <button onclick={() => (errorMsg = null)} class="text-red-300 hover:text-white">Dismiss</button>
        </div>
      {/if}

      {#if activeScreen === "home"}
        <div class="space-y-5">
          <div class="flex items-center justify-between border-b border-[#242a33] pb-3">
            <div>
              <h1 class="text-base font-semibold text-white">Workspace</h1>
              <p class="text-xs text-[#8b949e]">Local-first integration capture and deterministic replay</p>
            </div>
            {#if !connected}
              <button
                onclick={() => (activeScreen = "settings")}
                class="rounded border border-blue-500/50 bg-blue-600/20 px-3 py-1.5 text-xs font-medium text-blue-300 hover:bg-blue-600/30"
              >
                Connect Local Engine
              </button>
            {/if}
          </div>

          <!-- Quick Actions -->
          <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div class="border border-[#242a33] bg-[#111418] p-4">
              <h2 class="mb-3 font-mono text-xs font-semibold uppercase text-[#8b949e]">Start Recording</h2>
              <div class="flex gap-2">
                <input
                  bind:value={newSessionName}
                  placeholder="Session name (e.g. checkout-failure)"
                  class="flex-1 border border-[#242a33] bg-[#0b0d10] px-2.5 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none"
                />
                <button
                  onclick={() => void handleStartRecording()}
                  disabled={!connected || !selectedProject || !newSessionName.trim()}
                  class="border border-[#242a33] bg-[#1f2630] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2a3340] disabled:opacity-40"
                >
                  Start
                </button>
              </div>
            </div>

            <div class="border border-[#242a33] bg-[#111418] p-4">
              <h2 class="mb-3 font-mono text-xs font-semibold uppercase text-[#8b949e]">Import .capsule Archive</h2>
              <div class="flex gap-2">
                <input
                  bind:value={importPath}
                  placeholder="/path/to/checkout-failure.capsule"
                  class="flex-1 border border-[#242a33] bg-[#0b0d10] px-2.5 py-1.5 font-mono text-xs text-white focus:border-blue-500 focus:outline-none"
                />
                <button
                  onclick={() => void handleImport()}
                  disabled={!connected || !importPath.trim()}
                  class="border border-[#242a33] bg-[#1f2630] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2a3340] disabled:opacity-40"
                >
                  Import
                </button>
              </div>
            </div>
          </div>

          <!-- Sessions Table -->
          <div class="border border-[#242a33] bg-[#111418]">
            <div class="flex items-center justify-between border-b border-[#242a33] px-4 py-2.5">
              <h2 class="font-mono text-xs font-semibold uppercase text-[#8b949e]">
                Recording Sessions ({sessions.length}) · Imported ({importedSessions.length})
              </h2>
              <button
                onclick={() => void refreshAll()}
                disabled={!connected}
                class="text-xs text-[#8b949e] hover:text-white disabled:opacity-40"
              >
                Refresh
              </button>
            </div>
            {#if sessions.length === 0}
              <div class="p-6 text-center text-xs text-[#8b949e]">
                {connected
                  ? "No sessions recorded or imported yet. Start a recording or import a .capsule file."
                  : "Connect to the local Capsule engine in Settings to view sessions."}
              </div>
            {:else}
              <table class="w-full text-left text-xs">
                <thead class="border-b border-[#242a33] bg-[#161a20] font-mono text-[11px] text-[#8b949e]">
                  <tr>
                    <th class="px-4 py-2">Name</th>
                    <th class="px-4 py-2">ID</th>
                    <th class="px-4 py-2">Status</th>
                    <th class="px-4 py-2">Events</th>
                    <th class="px-4 py-2">Started</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-[#242a33]">
                  {#each sessions as sess}
                    <tr
                      onclick={() => void openSessionInspector(sess)}
                      class="cursor-pointer hover:bg-[#161a20]"
                    >
                      <td class="px-4 py-2 font-medium text-white">{sess.name}</td>
                      <td class="px-4 py-2 font-mono text-[#8b949e]">{sess.id}</td>
                      <td class="px-4 py-2 font-mono">{sess.status}</td>
                      <td class="px-4 py-2 font-mono">{sess.eventCount}</td>
                      <td class="px-4 py-2 font-mono text-[#8b949e]">{sess.startedAt}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            {/if}
          </div>
        </div>

      {:else if activeScreen === "project"}
        <div class="space-y-4">
          <h1 class="border-b border-[#242a33] pb-3 text-base font-semibold text-white">
            Project: {selectedProject?.name ?? "None selected"}
          </h1>
          {#if selectedProject}
            <div class="border border-[#242a33] bg-[#111418] p-4 font-mono text-xs">
              <div><span class="text-[#8b949e]">ID:</span> {selectedProject.id}</div>
              <div><span class="text-[#8b949e]">Path:</span> {selectedProject.rootPath}</div>
              <div><span class="text-[#8b949e]">Updated:</span> {selectedProject.updatedAt}</div>
            </div>
          {/if}
          <div class="border border-[#242a33] bg-[#111418] p-4">
            <h2 class="mb-3 font-mono text-xs font-semibold uppercase text-[#8b949e]">Register Project</h2>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                bind:value={newProjectName}
                placeholder="Project name"
                class="border border-[#242a33] bg-[#0b0d10] px-2.5 py-1.5 text-xs text-white"
              />
              <input
                bind:value={newProjectPath}
                placeholder="/path/to/project"
                class="border border-[#242a33] bg-[#0b0d10] px-2.5 py-1.5 font-mono text-xs text-white"
              />
              <button
                onclick={() => void handleCreateProject()}
                disabled={!connected}
                class="border border-[#242a33] bg-[#1f2630] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
              >
                Save Project
              </button>
            </div>
          </div>
        </div>

      {:else if activeScreen === "recording"}
        <div class="space-y-4">
          <h1 class="border-b border-[#242a33] pb-3 text-base font-semibold text-white">Recording</h1>
          {#if activeRecording}
            <div class="border border-red-500/40 bg-red-950/20 p-4">
              <div class="flex items-center justify-between">
                <div>
                  <div class="font-mono text-xs font-bold text-red-400">RECORDING ACTIVE</div>
                  <div class="mt-1 text-sm font-semibold text-white">{activeRecording.name}</div>
                  <div class="font-mono text-xs text-[#8b949e]">
                    {activeRecording.id} · Events: {activeRecording.eventCount} · Started: {activeRecording.startedAt}
                  </div>
                </div>
                <button
                  onclick={() => void handleStopRecording()}
                  class="border border-red-500/60 bg-red-600/20 px-4 py-2 text-xs font-semibold text-red-200 hover:bg-red-600/30"
                >
                  Stop Recording
                </button>
              </div>
            </div>
          {:else}
            <div class="border border-[#242a33] bg-[#111418] p-6 text-xs text-[#8b949e]">
              No active recording session. Start one from Home.
            </div>
          {/if}
        </div>

      {:else if activeScreen === "inspector"}
        <div class="flex h-full flex-col gap-3">
          <div class="flex items-center justify-between border-b border-[#242a33] pb-2">
            <div>
              <h1 class="text-sm font-semibold text-white">
                {selectedSession ? selectedSession.name : "Session Inspector"}
              </h1>
              {#if selectedSession}
                <div class="font-mono text-[11px] text-[#8b949e]">
                  {selectedSession.id} · {selectedSession.status} · {sessionEvents.length} events
                </div>
              {/if}
            </div>
            {#if selectedSession}
              <button
                onclick={() => (activeScreen = "replay")}
                class="border border-[#242a33] bg-[#1f2630] px-3 py-1 text-xs text-white hover:bg-[#2a3340]"
              >
                Replay Session
              </button>
            {/if}
          </div>

          <!-- Three-panel layout -->
          <div class="grid min-h-0 flex-1 grid-cols-12 gap-3">
            <!-- Panel 1: Event Timeline -->
            <div class="col-span-4 flex min-h-0 flex-col border border-[#242a33] bg-[#111418]">
              <div class="border-b border-[#242a33] p-2 space-y-1.5">
                <input
                  bind:value={eventSearch}
                  placeholder="Search events..."
                  class="w-full border border-[#242a33] bg-[#0b0d10] px-2 py-1 text-xs text-white"
                />
                <select
                  bind:value={eventTypeFilter}
                  class="w-full border border-[#242a33] bg-[#0b0d10] px-2 py-1 font-mono text-xs text-white"
                >
                  <option value="all">All types</option>
                  <option value="http.request">http.request</option>
                  <option value="http.response">http.response</option>
                  <option value="http.error">http.error</option>
                </select>
              </div>
              <div class="min-h-0 flex-1 divide-y divide-[#242a33] overflow-y-auto">
                {#each filteredEvents as evt}
                  <button
                    onclick={() => (selectedEvent = evt)}
                    class="flex w-full items-center justify-between px-3 py-2 text-left text-xs {selectedEvent?.id === evt.id
                      ? 'bg-[#1f2630] text-white'
                      : 'text-[#c9d1d9] hover:bg-[#161a20]'}"
                  >
                    <div class="min-w-0">
                      <div class="font-mono text-[11px]">#{evt.sequence} {evt.type}</div>
                      <div class="truncate font-mono text-[10px] text-[#8b949e]">{evt.source}</div>
                    </div>
                    <span class="ml-2 shrink-0 font-mono text-[10px] text-[#6e7681]">
                      +{evt.relativeTimeMs}ms
                    </span>
                  </button>
                {/each}
              </div>
            </div>

            <!-- Panel 2: Event Details -->
            <div class="col-span-4 min-h-0 overflow-y-auto border border-[#242a33] bg-[#111418] p-3">
              <div class="mb-2 flex items-center justify-between border-b border-[#242a33] pb-1.5">
                <span class="font-mono text-[11px] font-semibold uppercase text-[#8b949e]">Event Details</span>
                {#if selectedEvent}
                  <button
                    onclick={() => copyJson(selectedEvent)}
                    class="font-mono text-[11px] text-blue-400 hover:underline"
                  >
                    Copy JSON
                  </button>
                {/if}
              </div>
              {#if selectedEvent}
                <div class="space-y-1.5 font-mono text-xs">
                  <div><span class="text-[#8b949e]">ID:</span> {selectedEvent.id}</div>
                  <div><span class="text-[#8b949e]">Type:</span> {selectedEvent.type}</div>
                  <div><span class="text-[#8b949e]">Source:</span> {selectedEvent.source}</div>
                  <div><span class="text-[#8b949e]">Timestamp:</span> {selectedEvent.timestamp}</div>
                  {#if selectedEvent.parentEventId}
                    <div><span class="text-[#8b949e]">Parent:</span> {selectedEvent.parentEventId}</div>
                  {/if}
                  {#if selectedEvent.redaction.applied}
                    <div class="mt-2 border border-amber-500/40 bg-amber-950/30 p-2 text-[11px] text-amber-200">
                      Redaction applied:
                      {selectedEvent.redaction.redactedHeaders.join(", ")}
                      {selectedEvent.redaction.redactedJsonPaths.join(", ")}
                    </div>
                  {/if}
                </div>
              {:else}
                <div class="text-xs text-[#8b949e]">Select an event from the timeline.</div>
              {/if}
            </div>

            <!-- Panel 3: Request / Response Body -->
            <div class="col-span-4 min-h-0 overflow-y-auto border border-[#242a33] bg-[#111418] p-3">
              <div class="mb-2 border-b border-[#242a33] pb-1.5 font-mono text-[11px] font-semibold uppercase text-[#8b949e]">
                Payload
              </div>
              {#if selectedEvent}
                <pre class="overflow-x-auto font-mono text-[11px] text-[#c9d1d9]">{JSON.stringify(selectedEvent.data, null, 2)}</pre>
              {:else}
                <div class="text-xs text-[#8b949e]">No event selected.</div>
              {/if}
            </div>
          </div>
        </div>

      {:else if activeScreen === "replay"}
        <div class="space-y-4">
          <h1 class="border-b border-[#242a33] pb-3 text-base font-semibold text-white">Replay</h1>
          <div class="border border-[#242a33] bg-[#111418] p-4 space-y-3">
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <div class="mb-1 block font-mono text-[11px] text-[#8b949e]">Session</div>
                <div class="font-mono text-xs text-white">
                  {selectedSession ? `${selectedSession.name} (${selectedSession.id})` : "None selected"}
                </div>
              </div>
              <div>
                <label for="replay-mode" class="mb-1 block font-mono text-[11px] text-[#8b949e]">Mode</label>
                <select
                  id="replay-mode"
                  bind:value={replayMode}
                  class="w-full border border-[#242a33] bg-[#0b0d10] px-2 py-1 text-xs text-white"
                >
                  <option value="strict">strict (default)</option>
                  <option value="mock">mock</option>
                  <option value="permissive">permissive</option>
                </select>
              </div>
              <div>
                <label for="replay-speed" class="mb-1 block font-mono text-[11px] text-[#8b949e]">Speed Multiplier</label>
                <input
                  id="replay-speed"
                  type="number"
                  min="0.1"
                  step="0.5"
                  bind:value={replaySpeed}
                  class="w-full border border-[#242a33] bg-[#0b0d10] px-2 py-1 font-mono text-xs text-white"
                />
              </div>
            </div>
            <button
              onclick={() => void handleRunReplay()}
              disabled={!connected || !selectedSession}
              class="border border-[#242a33] bg-[#1f2630] px-4 py-1.5 text-xs font-medium text-white disabled:opacity-40"
            >
              Start Replay
            </button>
          </div>

          {#if lastReplay}
            <div class="border border-[#242a33] bg-[#111418] p-4 font-mono text-xs">
              <div class="mb-2 font-semibold text-white">
                Replay {lastReplay.replayRunId} ({lastReplay.mode}) — {lastReplay.status}
              </div>
              <div class="text-[#8b949e]">
                Total: {lastReplay.summary.totalRecorded} · Matched: {lastReplay.summary.matched} ·
                Missing: {lastReplay.summary.missing} · Unexpected: {lastReplay.summary.unexpected}
              </div>
            </div>
          {/if}
        </div>

      {:else if activeScreen === "comparison"}
        <div class="space-y-4">
          <h1 class="border-b border-[#242a33] pb-3 text-base font-semibold text-white">Replay Comparison</h1>
          {#if lastReplay}
            <div class="border border-[#242a33] bg-[#111418]">
              <table class="w-full text-left font-mono text-xs">
                <thead class="border-b border-[#242a33] bg-[#161a20] text-[11px] text-[#8b949e]">
                  <tr>
                    <th class="px-3 py-2">#</th>
                    <th class="px-3 py-2">Outcome</th>
                    <th class="px-3 py-2">Method</th>
                    <th class="px-3 py-2">URL</th>
                    <th class="px-3 py-2">Status / Reason</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-[#242a33]">
                  {#each lastReplay.items as item}
                    <tr>
                      <td class="px-3 py-2">{item.sequence}</td>
                      <td class="px-3 py-2">{item.outcome}</td>
                      <td class="px-3 py-2">{item.method}</td>
                      <td class="px-3 py-2">{item.url}</td>
                      <td class="px-3 py-2 text-[#8b949e]">{item.status ?? item.reason ?? "-"}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {:else}
            <div class="border border-[#242a33] bg-[#111418] p-6 text-xs text-[#8b949e]">
              Run a replay first to inspect side-by-side comparison results.
            </div>
          {/if}
        </div>

      {:else if activeScreen === "settings"}
        <div class="space-y-4">
          <h1 class="border-b border-[#242a33] pb-3 text-base font-semibold text-white">Settings</h1>
          <div class="border border-[#242a33] bg-[#111418] p-4 space-y-3 max-w-xl">
            <div>
              <label for="engine-url" class="mb-1 block font-mono text-[11px] text-[#8b949e]">Local Engine URL</label>
              <input
                id="engine-url"
                bind:value={engineUrl}
                class="w-full border border-[#242a33] bg-[#0b0d10] px-2.5 py-1.5 font-mono text-xs text-white"
              />
            </div>
            <div>
              <label for="engine-token" class="mb-1 block font-mono text-[11px] text-[#8b949e]">Session Auth Token</label>
              <input
                id="engine-token"
                type="password"
                bind:value={engineToken}
                placeholder="Token from engine.json"
                class="w-full border border-[#242a33] bg-[#0b0d10] px-2.5 py-1.5 font-mono text-xs text-white"
              />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label for="default-replay-mode" class="mb-1 block font-mono text-[11px] text-[#8b949e]">Default Replay Mode</label>
                <select
                  id="default-replay-mode"
                  bind:value={defaultReplayMode}
                  class="w-full border border-[#242a33] bg-[#0b0d10] px-2 py-1.5 text-xs text-white"
                >
                  <option value="strict">strict</option>
                  <option value="mock">mock</option>
                </select>
              </div>
              <div>
                <label for="max-capture-mb" class="mb-1 block font-mono text-[11px] text-[#8b949e]">Max Body Size (MB)</label>
                <input
                  id="max-capture-mb"
                  type="number"
                  bind:value={maxCaptureMb}
                  class="w-full border border-[#242a33] bg-[#0b0d10] px-2 py-1.5 font-mono text-xs text-white"
                />
              </div>
            </div>
            <button
              onclick={() => {
                localStorage.setItem("capsule_engine_url", engineUrl);
                localStorage.setItem("capsule_engine_token", engineToken);
                void connectAndRefresh();
              }}
              disabled={loading}
              class="border border-[#242a33] bg-[#1f2630] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#2a3340]"
            >
              {loading ? "Connecting..." : "Save & Connect"}
            </button>
          </div>
        </div>
      {/if}
    </main>
  </div>
</div>
