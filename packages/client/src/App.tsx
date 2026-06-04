import { useState, useEffect } from "react";
import InstructorView from "./views/InstructorView";
import PresentationView from "./views/PresentationView";
import StudentView from "./views/StudentView";
import InstructorLoginPrompt from "./components/InstructorLoginPrompt";
import { fetchInstructorSessionStatus } from "./hooks/api";

const DEFAULT_INSTRUCTOR_ROUTE_SEGMENT = "instructor";

function normalizeRouteSegment(value?: string): string {
  const trimmed = (value || "").trim().replace(/^\/+|\/+$/g, "");
  return trimmed || DEFAULT_INSTRUCTOR_ROUTE_SEGMENT;
}

const INSTRUCTOR_ROUTE_SEGMENT = normalizeRouteSegment(
  (import.meta as { env?: { VITE_INSTRUCTOR_ROUTE_SEGMENT?: string } }).env?.VITE_INSTRUCTOR_ROUTE_SEGMENT,
);
const INSTRUCTOR_HASH_ROUTE = `/${INSTRUCTOR_ROUTE_SEGMENT}`;

type AppPage = "home" | "instructor" | "join" | "student" | "presentation";
type AuthContext = "presentation";

interface AppRoute {
  page: AppPage;
  param?: string;
  next?: string;
  authContext?: AuthContext;
}

function sanitizeHashPath(value?: string | null): string | undefined {
  const trimmed = (value || "").trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return undefined;
  return trimmed;
}

function navigateToHashPath(path: string): void {
  window.location.hash = path;
}

function buildInstructorLoginHash(options: { next?: string; authContext?: AuthContext } = {}): string {
  const params = new URLSearchParams();
  const next = sanitizeHashPath(options.next);

  if (next) {
    params.set("next", next);
  }

  if (options.authContext) {
    params.set("context", options.authContext);
  }

  const query = params.toString();
  return `#${INSTRUCTOR_HASH_ROUTE}${query ? `?${query}` : ""}`;
}

/**
 * Simple hash-based routing:
 *   /             -> role picker (instructor or student)
 *   /<segment>    -> instructor session setup + control
 *   /join/:code   -> student join via session code
 *   /s/:sessionId -> student in-session (after join)
 *   /present/:id  -> read-only projector view for an active session
 */
function getRoute(): AppRoute {
  const hash = window.location.hash.replace(/^#/, "");
  const [path, queryString = ""] = hash.split("?");
  const params = new URLSearchParams(queryString);

  if (path === INSTRUCTOR_HASH_ROUTE || path === `${INSTRUCTOR_HASH_ROUTE}/`) {
    return {
      page: "instructor",
      next: sanitizeHashPath(params.get("next")),
      authContext: params.get("context") === "presentation" ? "presentation" : undefined,
    };
  }
  if (path.startsWith("/join/")) return { page: "join", param: path.split("/")[2] };
  if (path.startsWith("/s/")) return { page: "student", param: path.split("/")[2] };
  if (path.startsWith("/present/")) return { page: "presentation", param: path.split("/")[2] };
  return { page: "home" };
}

export default function App() {
  const [route, setRoute] = useState(getRoute);

  useEffect(() => {
    const onHash = () => setRoute(getRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  if (route.page === "instructor") {
    return <InstructorGate returnTo={route.next} authContext={route.authContext} />;
  }

  if (route.page === "join") {
    return <StudentView initialSessionCode={route.param} />;
  }

  if (route.page === "student") {
    return <StudentView initialSessionId={route.param} />;
  }

  if (route.page === "presentation" && route.param) {
    return (
      <PresentationView
        sessionId={route.param}
        loginHref={buildInstructorLoginHash({
          next: `/present/${route.param}`,
          authContext: "presentation",
        })}
      />
    );
  }

  // Home: role picker
  return (
    <div className="min-h-dvh flex flex-col items-center justify-center gap-8 p-6">
      <div className="text-center">
        <h1 className="mb-2 text-4xl font-bold tracking-tight text-white">mdq</h1>
        <p className="mx-auto max-w-3xl text-lg text-zinc-400">
          让选择题更适合课堂互动，使用 <span className="font-semibold text-indigo-300">MDQ</span>。
          <span className="font-medium text-zinc-200">
            {" "}面向人和智能体的 <span className="text-indigo-300">M</span>ark<span className="text-indigo-300">D</span>own <span className="text-indigo-300">Q</span>uizzes。
          </span>
          <br />
          <span className="text-zinc-300">无需笨重界面、专有平台或数据库。</span>
          <br />
          <span className="text-zinc-400">只需要自己的机器和一个公开安全入口。</span>
        </p>
      </div>
      <div className="flex w-full max-w-sm flex-col gap-4 sm:flex-row">
        <a
          href={`#${INSTRUCTOR_HASH_ROUTE}`}
          className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-center py-4 px-6 rounded-xl transition-colors text-lg"
        >
          教师端
        </a>
        <a
          href="#/join/"
          className="flex-1 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-white font-semibold text-center py-4 px-6 rounded-xl transition-colors text-lg"
        >
          学生端
        </a>
      </div>
      <a
        href="https://beian.miit.gov.cn/"
        target="_blank"
        rel="noreferrer"
        className="text-xs text-zinc-600 transition-colors hover:text-zinc-400"
      >
        晋ICP备2025069595号-2
      </a>
    </div>
  );
}

function InstructorGate({ returnTo, authContext }: { returnTo?: string; authContext?: AuthContext }) {
  const [checking, setChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchInstructorSessionStatus()
      .then((status) => {
        setAuthenticated(status.authenticated);
      })
      .catch(() => {
        setError("无法验证教师访问权限。");
      })
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    if (!checking && authenticated && returnTo) {
      navigateToHashPath(returnTo);
    }
  }, [authenticated, checking, returnTo]);

  if (checking) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6 text-zinc-300">
        正在验证教师访问权限...
      </div>
    );
  }

  if (authenticated && returnTo) {
    return (
      <div className="min-h-dvh flex items-center justify-center p-6 text-zinc-300">
        正在打开演示视图...
      </div>
    );
  }

  if (authenticated) {
    return <InstructorView />;
  }

  const isPresentationLogin = authContext === "presentation";
  const title = isPresentationLogin ? "需要教师登录" : "教师登录";
  const description = isPresentationLogin
    ? "启用教师密码后，演示模式需要登录。登录后会自动返回演示视图。"
    : "请输入教师密码以进入课堂控制台。";

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center gap-8 p-6">
      <InstructorLoginPrompt
        title={title}
        description={description}
        submitLabel={isPresentationLogin ? "登录并打开演示视图" : "登录"}
        onSuccess={() => {
          if (returnTo) {
            navigateToHashPath(returnTo);
            return;
          }
          setAuthenticated(true);
        }}
        backHref="#/"
        backLabel="返回首页"
        secondaryHref={`#${INSTRUCTOR_HASH_ROUTE}`}
        secondaryLabel="教师控制台"
      />
      {error && <p className="text-sm text-red-300">{error}</p>}
    </div>
  );
}
