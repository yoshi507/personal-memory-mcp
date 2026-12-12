"use client";

import { useCallback, useEffect, useState } from "react";
import type { Fact } from "@/lib/types";

/**
 * Admin UI for browsing / searching / editing / deleting memory facts.
 *
 * Nothing here is reachable without the MEMORY_TOKEN: the page itself holds
 * no data, every fact comes from /api/admin/*, and those routes require the
 * Bearer token or the httpOnly session cookie set by /api/admin/login after
 * the token is presented. The token is never kept in JS storage.
 */

const MUTATION_HEADERS = {
  "Content-Type": "application/json",
  "x-admin-request": "1",
};

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [token, setToken] = useState("");
  const [facts, setFacts] = useState<Fact[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [newFact, setNewFact] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");

  const load = useCallback(async (q: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/facts${q ? `?q=${encodeURIComponent(q)}` : ""}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (res.status === 401) {
        setAuthed(false);
        setFacts([]);
        return;
      }
      if (!res.ok) throw new Error(`Load failed (${res.status})`);
      const data = (await res.json()) as { facts: Fact[] };
      setFacts(data.facts);
      setAuthed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Load failed");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load("");
  }, [load]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ token }),
      });
      if (!res.ok) throw new Error("Wrong token");
      setToken("");
      await load(query);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await fetch("/api/admin/login", { method: "DELETE", credentials: "same-origin" });
    setAuthed(false);
    setFacts([]);
  }

  async function addFact(e: React.FormEvent) {
    e.preventDefault();
    if (!newFact.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/admin/facts", {
        method: "POST",
        headers: MUTATION_HEADERS,
        credentials: "same-origin",
        body: JSON.stringify({ fact: newFact.trim(), source: "admin UI" }),
      });
      if (!res.ok) throw new Error(`Add failed (${res.status})`);
      setNewFact("");
      await load(query);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Add failed");
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(id: string) {
    if (!editText.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/facts/${id}`, {
        method: "PATCH",
        headers: MUTATION_HEADERS,
        credentials: "same-origin",
        body: JSON.stringify({ fact: editText.trim(), source: "admin UI edit" }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? `Edit failed (${res.status})`);
      }
      setEditingId(null);
      await load(query);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Edit failed");
    } finally {
      setBusy(false);
    }
  }

  async function removeFact(fact: Fact) {
    if (!window.confirm(`Permanently delete this fact?\n\n${fact.fact}`)) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/facts/${fact.id}`, {
        method: "DELETE",
        headers: MUTATION_HEADERS,
        credentials: "same-origin",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error ?? `Delete failed (${res.status})`);
      }
      await load(query);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  if (authed === null) {
    return (
      <main style={styles.main}>
        <h1>Memory admin</h1>
        <p>Checking session…</p>
      </main>
    );
  }

  if (!authed) {
    return (
      <main style={styles.main}>
        <h1>Memory admin</h1>
        <p>Enter your MEMORY_TOKEN to browse and manage facts.</p>
        <form onSubmit={login} style={styles.row}>
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="MEMORY_TOKEN"
            autoComplete="current-password"
            style={{ ...styles.input, flex: 1 }}
          />
          <button type="submit" disabled={busy || !token} style={styles.button}>
            Log in
          </button>
        </form>
        {error && <p style={styles.error}>{error}</p>}
      </main>
    );
  }

  return (
    <main style={styles.main}>
      <div style={{ ...styles.row, justifyContent: "space-between" }}>
        <h1 style={{ margin: 0 }}>Memory admin</h1>
        <button onClick={logout} style={styles.button}>
          Log out
        </button>
      </div>
      <p style={styles.muted}>
        {facts.length} current fact{facts.length === 1 ? "" : "s"}
        {query ? ` matching “${query}” (ranked)` : ""}. Edits supersede the old
        fact (kept 4 hours); deletes are permanent.
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load(query);
        }}
        style={styles.row}
      >
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search facts…"
          style={{ ...styles.input, flex: 1 }}
        />
        <button type="submit" disabled={busy} style={styles.button}>
          Search
        </button>
        {query && (
          <button
            type="button"
            disabled={busy}
            style={styles.button}
            onClick={() => {
              setQuery("");
              void load("");
            }}
          >
            Clear
          </button>
        )}
      </form>

      <form onSubmit={addFact} style={{ ...styles.row, marginTop: "0.75rem" }}>
        <input
          value={newFact}
          onChange={(e) => setNewFact(e.target.value)}
          placeholder="Add a new fact…"
          style={{ ...styles.input, flex: 1 }}
        />
        <button type="submit" disabled={busy || !newFact.trim()} style={styles.button}>
          Add
        </button>
      </form>

      {error && <p style={styles.error}>{error}</p>}
      {busy && <p style={styles.muted}>Working…</p>}

      <ul style={styles.list}>
        {facts.map((fact) => (
          <li key={fact.id} style={styles.card}>
            {editingId === fact.id ? (
              <>
                <textarea
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  rows={3}
                  style={{ ...styles.input, width: "100%", boxSizing: "border-box" }}
                />
                <div style={{ ...styles.row, marginTop: "0.5rem" }}>
                  <button
                    disabled={busy || !editText.trim()}
                    style={styles.button}
                    onClick={() => void saveEdit(fact.id)}
                  >
                    Save edit
                  </button>
                  <button
                    disabled={busy}
                    style={styles.button}
                    onClick={() => setEditingId(null)}
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <>
                <p style={{ margin: "0 0 0.4rem" }}>{fact.fact}</p>
                <p style={styles.meta}>
                  {fact.fact_date} · {fact.source} · <code>{fact.id}</code>
                </p>
                <div style={styles.row}>
                  <button
                    disabled={busy}
                    style={styles.button}
                    onClick={() => {
                      setEditingId(fact.id);
                      setEditText(fact.fact);
                    }}
                  >
                    Edit
                  </button>
                  <button
                    disabled={busy}
                    style={{ ...styles.button, color: "#b91c1c" }}
                    onClick={() => void removeFact(fact)}
                  >
                    Delete
                  </button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      {facts.length === 0 && !busy && <p style={styles.muted}>No facts found.</p>}
    </main>
  );
}

const styles: Record<string, React.CSSProperties> = {
  main: { maxWidth: 760, margin: "0 auto", colorScheme: "light dark" },
  row: { display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" },
  input: {
    padding: "0.55rem 0.7rem",
    borderRadius: 8,
    border: "1px solid #8886",
    background: "transparent",
    color: "inherit",
    font: "inherit",
  },
  button: {
    padding: "0.55rem 0.9rem",
    borderRadius: 8,
    border: "1px solid #8886",
    background: "transparent",
    color: "inherit",
    font: "inherit",
    cursor: "pointer",
  },
  list: { listStyle: "none", padding: 0, margin: "1rem 0", display: "grid", gap: "0.75rem" },
  card: { border: "1px solid #8886", borderRadius: 10, padding: "0.9rem 1rem" },
  meta: { margin: "0 0 0.6rem", fontSize: "0.85em", opacity: 0.7, wordBreak: "break-all" },
  muted: { opacity: 0.75 },
  error: { color: "#b91c1c" },
};
