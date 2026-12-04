import { useEffect, useState } from "react";

/** Describes the visible lifecycle of a cancellable data request. */
type Resource<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "unavailable" };

/** Loads data and cancels stale requests when the loader or screen changes. */
export function useResource<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [resource, setResource] = useState<Resource<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  // Ignore responses from a previous screen or an earlier retry.
  useEffect(() => {
    const request = new AbortController();
    setResource({ status: "loading" });
    void load(request.signal).then(
      (data) => {
        if (!request.signal.aborted) {
          setResource({ status: "ready", data });
        }
      },
      () => {
        if (!request.signal.aborted) {
          setResource({ status: "unavailable" });
        }
      },
    );

    return () => request.abort();
  }, [load, attempt]);

  return { resource, retry: () => setAttempt((previous) => previous + 1) };
}
