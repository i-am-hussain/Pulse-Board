import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Role, UserDTO, WorkspaceDTO } from "../../../shared/index.ts";
import { api, ApiError, setActiveWorkspaceId } from "../lib/api.ts";

interface LoginInput {
  email: string;
  password: string;
}

interface RegisterInput {
  name: string;
  email: string;
  password: string;
  workspaceName: string;
}

interface AuthResponse {
  user: UserDTO;
  workspace: WorkspaceDTO | null;
  csrfToken: string;
}

interface AuthContextValue {
  loading: boolean;
  user: UserDTO | null;
  workspace: WorkspaceDTO | null;
  workspaces: WorkspaceDTO[];
  role: Role | null;
  login: (input: LoginInput) => Promise<WorkspaceDTO | null>;
  register: (input: RegisterInput) => Promise<WorkspaceDTO | null>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  selectWorkspace: (workspaceId: string) => Promise<void>;
  applyWorkspace: (workspace: WorkspaceDTO) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<UserDTO | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceDTO | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceDTO[]>([]);
  const userRef = useRef<UserDTO | null>(null);
  userRef.current = user;

  const loadWorkspaceList = useCallback(async () => {
    try {
      const data = await api<{
        workspace: WorkspaceDTO;
        workspaces: WorkspaceDTO[];
      }>("/workspaces/current");
      setWorkspace(data.workspace);
      setWorkspaces(data.workspaces ?? [data.workspace]);
      setActiveWorkspaceId(data.workspace.id);
    } catch {
      // The user may not belong to a workspace; keep the current state.
    }
  }, []);

  const applyAuth = useCallback(
    async (auth: AuthResponse) => {
      setUser(auth.user);
      if (auth.workspace) {
        setWorkspace(auth.workspace);
        setActiveWorkspaceId(auth.workspace.id);
        await loadWorkspaceList();
      } else {
        setWorkspace(null);
        setWorkspaces([]);
        setActiveWorkspaceId(null);
      }
    },
    [loadWorkspaceList],
  );

  const refresh = useCallback(async () => {
    try {
      const data = await api<AuthResponse>("/auth/me");
      setUser(data.user);
      setWorkspace(data.workspace);
      if (data.workspace) {
        setActiveWorkspaceId(data.workspace.id);
        await loadWorkspaceList();
      } else {
        setWorkspaces([]);
      }
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.status === 401 || err.status === 403)
      ) {
        setUser(null);
        setWorkspace(null);
        setWorkspaces([]);
        setActiveWorkspaceId(null);
      }
    }
  }, [loadWorkspaceList]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await api<AuthResponse>("/auth/me");
        if (cancelled) return;
        setUser(data.user);
        setWorkspace(data.workspace);
        if (data.workspace) {
          setActiveWorkspaceId(data.workspace.id);
          await loadWorkspaceList();
        }
      } catch {
        // Not signed in.
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadWorkspaceList]);

  const login = useCallback(
    async (input: LoginInput) => {
      const data = await api<AuthResponse>("/auth/login", {
        method: "POST",
        body: input,
      });
      await applyAuth(data);
      return data.workspace;
    },
    [applyAuth],
  );

  const register = useCallback(
    async (input: RegisterInput) => {
      const data = await api<AuthResponse>("/auth/register", {
        method: "POST",
        body: input,
      });
      await applyAuth(data);
      return data.workspace;
    },
    [applyAuth],
  );

  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } finally {
      setUser(null);
      setWorkspace(null);
      setWorkspaces([]);
      setActiveWorkspaceId(null);
    }
  }, []);

  const selectWorkspace = useCallback(async (workspaceId: string) => {
    setActiveWorkspaceId(workspaceId);
    try {
      const data = await api<{
        workspace: WorkspaceDTO;
        workspaces: WorkspaceDTO[];
      }>("/workspaces/current");
      setWorkspace(data.workspace);
      setWorkspaces(data.workspaces ?? [data.workspace]);
    } catch {
      // ignore
    }
  }, []);

  const applyWorkspace = useCallback((ws: WorkspaceDTO) => {
    setWorkspace(ws);
    setWorkspaces((prev) =>
      prev.map((w) => (w.id === ws.id ? { ...w, ...ws } : w)),
    );
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      loading,
      user,
      workspace,
      workspaces,
      role: workspace?.role ?? null,
      login,
      register,
      logout,
      refresh,
      selectWorkspace,
      applyWorkspace,
    }),
    [
      loading,
      user,
      workspace,
      workspaces,
      login,
      register,
      logout,
      refresh,
      selectWorkspace,
      applyWorkspace,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
