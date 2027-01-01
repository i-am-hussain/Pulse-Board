import { useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";
import { socketOrigin } from "./api.ts";

type EventHandler = (payload: unknown) => void;

/**
 * Join the authenticated workspace room and subscribe to real-time events.
 * On reconnect the handler map's `onResync` callback runs so the page can
 * refetch canonical state from the API (events are not guaranteed to arrive).
 */
export function useWorkspaceSocket(
  workspaceId: string | null | undefined,
  events: Record<string, EventHandler>,
  onResync?: () => void,
) {
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const resyncRef = useRef(onResync);
  resyncRef.current = onResync;

  useEffect(() => {
    if (!workspaceId) return;
    let disposed = false;
    let hasConnected = false;
    let socket: Socket | null = null;

    const join = () => {
      socket?.emit(
        "workspace:join",
        { workspaceId },
        (ack: { ok: boolean }) => {
          if (!ack?.ok && !disposed) {
            // Membership may have changed; fall back to an API refetch next time.
            resyncRef.current?.();
          }
        },
      );
    };

    try {
      socket = io(socketOrigin(), {
        withCredentials: true,
        transports: ["websocket", "polling"],
      });
    } catch {
      return;
    }

    const eventNames = Object.keys(eventsRef.current);

    socket.on("connect", () => {
      join();
      if (hasConnected) resyncRef.current?.();
      hasConnected = true;
    });
    socket.on("disconnect", () => {
      // socket.io reconnects automatically; the connect handler triggers a resync.
    });
    socket.io.on("reconnect", () => {
      join();
    });

    for (const name of eventNames) {
      socket.on(name, (payload: unknown) => {
        if (!disposed) eventsRef.current[name]?.(payload);
      });
    }

    return () => {
      disposed = true;
      socket?.removeAllListeners();
      socket?.disconnect();
    };
    // Re-join only when the workspace changes; handlers are read from refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);
}

/** Subscribe to a public status page room. Only receives a ping; refetch canonical public data. */
export function usePublicStatusSocket(
  slug: string | undefined,
  onChange: () => void,
) {
  const changeRef = useRef(onChange);
  changeRef.current = onChange;

  useEffect(() => {
    if (!slug) return;
    let disposed = false;
    let socket: Socket | null = null;
    try {
      socket = io(socketOrigin(), { transports: ["websocket", "polling"] });
    } catch {
      return;
    }

    const join = () => {
      socket?.emit("public:join", { slug }, () => undefined);
    };

    socket.on("connect", join);
    socket.on("public:status:changed", () => {
      if (!disposed) changeRef.current();
    });
    socket.on("public:status:disabled", () => {
      if (!disposed) changeRef.current();
    });
    socket.io.on("reconnect", () => {
      join();
      if (!disposed) changeRef.current();
    });

    return () => {
      disposed = true;
      socket?.removeAllListeners();
      socket?.disconnect();
    };
  }, [slug]);
}
