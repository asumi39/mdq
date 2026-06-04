import { useState, useEffect, useCallback, useRef } from "react";
import { useSocket } from "../hooks/useSocket";
import type { QuestionState, RevealState } from "../hooks/useSocket";
import {
  fetchQuizzes,
  reloadQuizzes,
  uploadQuizFile,
  createSession,
  startSession,
  nextQuestion,
  closeQuestion,
  revealAnswer,
  endSession,
  showLeaderboard,
  hideLeaderboard,
  fetchSessionAccessInfo,
  fetchSessionStateForRestore,
  type QuizSummary,
  type CreateSessionResponse,
} from "../hooks/api";
import type { AccessInfo, SessionState } from "@mdq/shared";
import Timer from "../components/Timer";
import Leaderboard from "../components/Leaderboard";
import OpenResponseList from "../components/OpenResponseList";
import QRPanel from "../components/QRPanel";
import QuizHtml from "../components/QuizHtml";
import { getQuestionModeText, getRevealActionLabel } from "../questionMode";

type InstructorPhase = "setup" | "lobby" | "live" | "ended";
const INSTRUCTOR_RESTORE_KEY = "mdquiz_instructor_session";
const INSTRUCTOR_RESTORE_SUCCESS_NOTICE = "已在刷新后恢复当前会话。";

interface StoredInstructorRestore {
  sessionId: string;
  sessionCode: string;
  week: string;
  createdAt: number;
}

function formatQuizLabel(quizKey: string): string {
  const normalized = quizKey.trim();
  if (!normalized) return "MDQ";
  if (/\bmdq\b/i.test(normalized)) return normalized;
  return `${normalized} MDQ`;
}

function clearInstructorRestore(): void {
  try {
    sessionStorage.removeItem(INSTRUCTOR_RESTORE_KEY);
  } catch {
    // ignore
  }
}

function saveInstructorRestore(restore: StoredInstructorRestore): void {
  try {
    sessionStorage.setItem(INSTRUCTOR_RESTORE_KEY, JSON.stringify(restore));
  } catch {
    // ignore
  }
}

export default function InstructorView() {
  // Setup state
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [selectedWeek, setSelectedWeek] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  // Session state
  const [sessionInfo, setSessionInfo] = useState<CreateSessionResponse | null>(null);
  const [accessInfo, setAccessInfo] = useState<AccessInfo | null>(null);
  const [phase, setPhase] = useState<InstructorPhase>("setup");
  const [totalQuestionsInQuiz, setTotalQuestionsInQuiz] = useState(0);
  const [questionHeadings, setQuestionHeadings] = useState<string[]>([]);
  const [quizLabel, setQuizLabel] = useState("");
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);
  const restoreAttemptedRef = useRef(false);

  // Socket connection (instructor role)
  const sock = useSocket(sessionInfo?.sessionId ?? null, "instructor");

  // Derive phase from socket session state
  useEffect(() => {
    if (!sock.sessionState) return;
    const s = sock.sessionState;
    if (s === "LOBBY") setPhase("lobby");
    else if (s === "ENDED") setPhase("ended");
    else setPhase("live");
  }, [sock.sessionState]);

  // Load quizzes on mount
  useEffect(() => {
    fetchQuizzes()
      .then((q) => {
        setQuizzes(q);
        if (q.length > 0) setSelectedWeek(q[0].week);
      })
      .catch((e) => setErrorMsg(e.message));
  }, []);

  useEffect(() => {
    if (restoreAttemptedRef.current) return;
    restoreAttemptedRef.current = true;

    let stored: StoredInstructorRestore | null = null;
    try {
      const raw = sessionStorage.getItem(INSTRUCTOR_RESTORE_KEY);
      if (raw) {
        stored = JSON.parse(raw) as StoredInstructorRestore;
      }
    } catch {
      clearInstructorRestore();
      return;
    }

    if (!stored?.sessionId) {
      return;
    }

    setLoading(true);
    setErrorMsg(null);

    fetchSessionStateForRestore(stored.sessionId)
      .then(async (snapshot) => {
        const restoredInfo: CreateSessionResponse = {
          sessionId: snapshot.sessionId,
          sessionCode: snapshot.sessionCode,
          joinUrl: `/join/${snapshot.sessionCode}`,
          questionHeadings: snapshot.questionHeadings || [],
        };

        setSessionInfo(restoredInfo);
        setSelectedWeek(snapshot.week);
        setTotalQuestionsInQuiz(snapshot.questionCount);
        setQuestionHeadings(snapshot.questionHeadings || []);
        setQuizLabel(formatQuizLabel(snapshot.week));

        if (snapshot.state === "LOBBY") {
          setPhase("lobby");
        } else {
          setPhase("live");
        }

        try {
          const ai = await fetchSessionAccessInfo(snapshot.sessionId);
          setAccessInfo(ai);
        } catch {
          // Non-critical
        }

        setRestoreNotice(INSTRUCTOR_RESTORE_SUCCESS_NOTICE);
      })
      .catch((error) => {
        clearInstructorRestore();
        const message = error instanceof Error ? error.message : "无法恢复上一次会话。";
        if (/ended|not found|missing|已结束|未找到|缺少/i.test(message)) {
          setRestoreNotice("上一次会话已不可用。准备好后请开始新的会话。");
        } else {
          setRestoreNotice("无法恢复上一次会话。准备好后请开始新的会话。");
        }
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!sessionInfo) {
      clearInstructorRestore();
      return;
    }

    if (phase === "ended" || phase === "setup") {
      clearInstructorRestore();
      return;
    }

    saveInstructorRestore({
      sessionId: sessionInfo.sessionId,
      sessionCode: sessionInfo.sessionCode,
      week: selectedWeek,
      createdAt: Date.now(),
    });
  }, [sessionInfo, phase, selectedWeek]);

  // ── Actions ──────────────────────────────

  const handleCreateSession = useCallback(async () => {
    if (!selectedWeek) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const info = await createSession(selectedWeek);
      setSessionInfo(info);
      const quiz = quizzes.find((q) => q.week === selectedWeek);
      if (quiz) setTotalQuestionsInQuiz(quiz.questionCount);
      setQuestionHeadings(info.questionHeadings || []);
      setQuizLabel(formatQuizLabel(quiz?.week || selectedWeek));
      setRestoreNotice(null);
      setPhase("lobby");

      // Fetch session-specific access info for QR/URL display
      try {
        const ai = await fetchSessionAccessInfo(info.sessionId);
        setAccessInfo(ai);
      } catch {
        // Non-critical
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "创建会话失败");
    } finally {
      setLoading(false);
    }
  }, [selectedWeek, quizzes]);

  const handleReloadQuizzes = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setUploadNotice(null);
    try {
      const result = await reloadQuizzes();
      setQuizzes(result.quizzes);
      if (!result.quizzes.find((q) => q.week === selectedWeek) && result.quizzes.length > 0) {
        setSelectedWeek(result.quizzes[0].week);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "重新加载题目失败");
    } finally {
      setLoading(false);
    }
  }, [selectedWeek]);

  const handleUploadQuiz = useCallback(async () => {
    if (!uploadFile) return;
    setLoading(true);
    setErrorMsg(null);
    setUploadNotice(null);
    try {
      const result = await uploadQuizFile(uploadFile);
      setQuizzes(result.quizzes);
      setSelectedWeek(result.week);
      setUploadFile(null);
      if (uploadInputRef.current) {
        uploadInputRef.current.value = "";
      }
      setUploadNotice(`已上传 ${result.filename}，题库已更新。`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "上传题目文件失败");
    } finally {
      setLoading(false);
    }
  }, [uploadFile]);

  const handleAction = useCallback(
    async (action: () => Promise<unknown>, label: string) => {
      setRestoreNotice((current) => (
        current === INSTRUCTOR_RESTORE_SUCCESS_NOTICE ? null : current
      ));
      setLoading(true);
      setErrorMsg(null);
      try {
        await action();
      } catch (e) {
        setErrorMsg(e instanceof Error ? e.message : `操作失败：${label}`);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const handleBackToSetup = useCallback(() => {
    sock.disconnect();
    clearInstructorRestore();
    setSessionInfo(null);
    setAccessInfo(null);
    setTotalQuestionsInQuiz(0);
    setQuestionHeadings([]);
    setQuizLabel("");
    setRestoreNotice(null);
    setErrorMsg(null);
    setPhase("setup");
  }, [sock]);

  const sid = sessionInfo?.sessionId ?? "";

  // ── Setup Phase ──────────────────────────
  if (phase === "setup") {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-8 p-8">
        <a href="#/" className="absolute top-6 left-6 text-zinc-500 hover:text-zinc-300 text-sm">
          &larr; 返回
        </a>
        <h1 className="text-3xl font-bold text-white">开始课堂测验</h1>

        {errorMsg && (
          <div className="bg-red-900/50 border border-red-700 text-red-200 px-4 py-3 rounded-xl max-w-md w-full text-center">
            {errorMsg}
          </div>
        )}

        {restoreNotice && (
          <div className="bg-emerald-900/40 border border-emerald-700 text-emerald-100 px-4 py-3 rounded-xl max-w-2xl w-full text-center text-sm">
            {restoreNotice}
          </div>
        )}

        <div className="w-full max-w-md space-y-6">
          <div className="rounded-xl border border-zinc-700 bg-zinc-900/60 p-4 space-y-3">
            <div>
              <label htmlFor="quiz-upload" className="block text-zinc-300 text-sm mb-2 font-medium">
                上传 Markdown 题目文件
              </label>
              <input
                ref={uploadInputRef}
                id="quiz-upload"
                type="file"
                accept=".md,text/markdown,text/plain"
                disabled={loading}
                onChange={(event) => {
                  setUploadNotice(null);
                  setErrorMsg(null);
                  setUploadFile(event.target.files?.[0] ?? null);
                }}
                className="block w-full text-sm text-zinc-300 file:mr-4 file:rounded-lg file:border-0 file:bg-zinc-700 file:px-4 file:py-2 file:text-sm file:font-medium file:text-zinc-100 hover:file:bg-zinc-600 disabled:text-zinc-500"
              />
            </div>
            <p className="text-xs text-zinc-500">
              文件名需为 week01.md 或 week09-lab.md 这类格式；上传后会自动校验并刷新题库。
            </p>
            {uploadNotice && (
              <div className="rounded-lg border border-emerald-700 bg-emerald-900/30 px-3 py-2 text-sm text-emerald-100">
                {uploadNotice}
              </div>
            )}
            <button
              type="button"
              onClick={handleUploadQuiz}
              disabled={loading || !uploadFile}
              className="w-full bg-zinc-800 hover:bg-zinc-700 disabled:bg-zinc-700 disabled:text-zinc-500 border border-zinc-700 text-zinc-200 font-medium py-3 rounded-xl transition-colors"
            >
              {loading ? "正在上传..." : "上传题目文件"}
            </button>
          </div>

          {quizzes.length === 0 ? (
            <p className="text-zinc-400 text-center">未找到题目文件。可以在这里上传 Markdown 题目文件。</p>
          ) : (
            <>
            <div>
              <label htmlFor="quiz-select" className="block text-zinc-400 text-sm mb-2 font-medium">选择测验</label>
              <select
                id="quiz-select"
                value={selectedWeek}
                onChange={(e) => setSelectedWeek(e.target.value)}
                className="w-full bg-zinc-800 border border-zinc-700 rounded-xl px-4 py-3 text-white text-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {quizzes.map((q) => (
                  <option key={q.week} value={q.week}>
                    {q.title}{/\d+\s*question/i.test(q.title) ? "" : `（${q.questionCount} 题）`}
                  </option>
                ))}
              </select>
            </div>
            <button
              onClick={handleReloadQuizzes}
              disabled={loading}
              className="w-full bg-zinc-800 hover:bg-zinc-700 disabled:bg-zinc-700 disabled:text-zinc-500 border border-zinc-700 text-zinc-200 font-medium py-3 rounded-xl transition-colors"
            >
              {loading ? "正在重新加载..." : "重新加载题目文件"}
            </button>
            <button
              onClick={handleCreateSession}
              disabled={loading || !selectedWeek}
              className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:bg-zinc-700 disabled:text-zinc-500 text-white font-semibold py-4 rounded-xl transition-colors text-lg"
            >
              {loading ? "正在创建..." : "创建会话"}
            </button>
            </>
          )}
        </div>
      </div>
    );
  }

  // ── Lobby Phase ──────────────────────────
  if (phase === "lobby") {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-8 p-8">
        <button
          onClick={handleBackToSetup}
          className="absolute top-6 left-6 text-zinc-500 hover:text-zinc-300 text-sm"
        >
          &larr; 返回设置
        </button>
        <h1 className="text-2xl font-bold text-white">等待学生加入</h1>

        {/* QR + Join Info */}
        {accessInfo && sessionInfo && (
          <QRPanel
            qrDataUrl={accessInfo.qrCodeDataUrl}
            fullUrl={accessInfo.fullUrl}
            shortUrl={accessInfo.shortUrl}
            sessionCode={sessionInfo.sessionCode}
            presentationUrl={accessInfo.presentationUrl}
          />
        )}
        {!accessInfo && sessionInfo && (
          <div className="text-center">
            <p className="text-zinc-400 text-sm mb-1">会话码</p>
            <p className="text-5xl font-mono font-bold text-white tracking-[0.2em]">
              {sessionInfo.sessionCode}
            </p>
          </div>
        )}

        {/* Participant count */}
        <div className="text-center">
          <span className="text-5xl font-bold text-white tabular-nums">
            {sock.participants?.count ?? 0}
          </span>
          <span className="text-zinc-400 text-lg ml-2">位学生已加入</span>
        </div>

        {/* Participant list */}
        {sock.participants && sock.participants.count > 0 && (
          <div className="bg-zinc-800/50 rounded-xl p-4 max-w-lg w-full max-h-48 overflow-y-auto">
            <div className="flex flex-wrap gap-2">
              {sock.participants.participants.map((p) => (
                <span
                  key={p.studentId}
                  className="bg-zinc-700 text-zinc-200 px-3 py-1 rounded-full text-sm"
                >
                  {p.displayName || p.studentId}
                </span>
              ))}
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="bg-red-900/50 border border-red-700 text-red-200 px-4 py-3 rounded-xl">
            {errorMsg}
          </div>
        )}

        {restoreNotice && (
          <div className="bg-emerald-900/40 border border-emerald-700 text-emerald-100 px-4 py-3 rounded-xl text-sm text-center max-w-2xl w-full">
            {restoreNotice}
          </div>
        )}

        <button
          onClick={() => handleAction(() => startSession(sid), "开始")}
          disabled={loading}
          className="bg-emerald-600 hover:bg-emerald-500 disabled:bg-zinc-700 text-white font-semibold py-4 px-12 rounded-xl transition-colors text-xl"
        >
          {loading ? "正在开始..." : "开始测验"}
        </button>
      </div>
    );
  }

  // ── Ended Phase ──────────────────────────
  if (phase === "ended") {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-8 p-8">
        <h1 className="text-3xl font-bold text-white">会话已结束</h1>
        {quizLabel && (
          <h2 className="text-xl font-semibold text-zinc-300 text-center">
            {quizLabel.toUpperCase()} 排行榜
          </h2>
        )}
        <Leaderboard
          entries={sock.leaderboard}
          totalQuestions={sock.totalQuestions ?? totalQuestionsInQuiz}
          maxRows={15}
        />
        <a
          href="#/"
          className="bg-zinc-800 hover:bg-zinc-700 text-white font-semibold py-3 px-8 rounded-xl transition-colors"
        >
          返回首页
        </a>
      </div>
    );
  }

  // ── Live Phase (QUESTION_OPEN, QUESTION_CLOSED, REVEAL, LEADERBOARD) ──
  return (
    <LiveView
      sock={sock}
      sessionId={sid}
      sessionCode={sessionInfo?.sessionCode || ""}
      accessInfo={accessInfo}
      totalQuestionsInQuiz={totalQuestionsInQuiz}
      questionHeadings={questionHeadings}
      quizLabel={quizLabel}
      loading={loading}
      errorMsg={errorMsg}
      restoreNotice={restoreNotice}
      onAction={handleAction}
    />
  );
}

// ── Live sub-view ──────────────────────────

function LiveView({
  sock,
  sessionId,
  sessionCode,
  accessInfo,
  totalQuestionsInQuiz,
  questionHeadings,
  quizLabel,
  loading,
  errorMsg,
  restoreNotice,
  onAction,
}: {
  sock: ReturnType<typeof useSocket>;
  sessionId: string;
  sessionCode: string;
  accessInfo: AccessInfo | null;
  totalQuestionsInQuiz: number;
  questionHeadings: string[];
  quizLabel: string;
  loading: boolean;
  errorMsg: string | null;
  restoreNotice: string | null;
  onAction: (action: () => Promise<unknown>, label: string) => void;
}) {
  const state = sock.sessionState as SessionState;
  const q = sock.currentQuestion as QuestionState | null;
  const rev = sock.reveal as RevealState | null;

  const [reviewQuestionIndex, setReviewQuestionIndex] = useState<number | null>(null);
  const [questionCache, setQuestionCache] = useState<Record<number, QuestionState>>({});
  const [revealCache, setRevealCache] = useState<Record<number, RevealState>>({});

  useEffect(() => {
    if (!q) return;
    setQuestionCache((prev) => ({ ...prev, [q.questionIndex]: q }));
  }, [q]);

  useEffect(() => {
    if (!rev) return;
    setRevealCache((prev) => ({ ...prev, [rev.questionIndex]: rev }));
  }, [rev]);

  const isReviewing = reviewQuestionIndex !== null;
  const liveQuestionIndex = q?.questionIndex ?? rev?.questionIndex ?? -1;
  const availableRevealIndices = Object.keys(revealCache)
    .map((idx) => parseInt(idx, 10))
    .filter((idx) => !Number.isNaN(idx))
    .sort((a, b) => a - b);
  const latestPriorReveal = availableRevealIndices.filter((idx) => idx < liveQuestionIndex).pop();

  const displayQuestion = isReviewing && reviewQuestionIndex !== null
    ? questionCache[reviewQuestionIndex] ?? null
    : q;
  const displayReveal = isReviewing && reviewQuestionIndex !== null
    ? revealCache[reviewQuestionIndex] ?? null
    : rev;
  const showDetailedRevealChoices = state === "REVEAL" && !!displayReveal && !!displayQuestion;
  const getQuestionHeading = useCallback((questionIndex: number | null | undefined): string | null => {
    if (questionIndex === null || questionIndex === undefined || questionIndex < 0) {
      return null;
    }
    return questionHeadings[questionIndex] || null;
  }, [questionHeadings]);
  const displayHeading = getQuestionHeading(displayQuestion?.questionIndex) || displayQuestion?.topic || null;
  const nextQuestionHeading = isReviewing
    ? null
    : getQuestionHeading(liveQuestionIndex >= 0 ? liveQuestionIndex + 1 : 0);

  // Determine which controls to show
  const canClose = state === "QUESTION_OPEN";
  const canReveal = state === "QUESTION_CLOSED";
  const canNext =
    state === "REVEAL" &&
    q &&
    q.questionIndex < totalQuestionsInQuiz - 1;
  const canShowLeaderboard = state === "REVEAL";
  const isFinalQuestion = liveQuestionIndex >= totalQuestionsInQuiz - 1;
  const displayQuestionModeText = displayQuestion
    ? getQuestionModeText(displayQuestion.questionType, displayQuestion.allowsMultiple)
    : "";
  const liveRevealActionLabel = getRevealActionLabel(q?.questionType ?? "multiple_choice");
  const liveOpenResponses = displayQuestion?.questionType === "open_response"
    ? sock.answerCount?.openResponses ?? []
    : [];
  const revealOpenResponses = displayReveal?.questionType === "open_response"
    ? displayReveal.openResponses
    : [];

  return (
    <div className={`min-h-dvh flex flex-col p-6 lg:p-10 ${accessInfo && sessionCode ? "lg:pr-56" : ""}`}>
      {/* Top bar: question progress + timer + participant count */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-4">
          {displayQuestion && (
            <span className="text-zinc-400 text-lg font-medium">
              Q{displayQuestion.questionIndex + 1}/{totalQuestionsInQuiz}
            </span>
          )}
          {displayQuestion && (
            <span className="text-zinc-600 text-sm">
              {displayHeading}
            </span>
          )}
        </div>
        <div className="flex items-center gap-4">
          {/* Answered count */}
          {sock.answerCount && (state === "QUESTION_OPEN" || state === "QUESTION_CLOSED") && (
            <span className="text-zinc-400 font-mono tabular-nums">
              已答 {sock.answerCount.submitted}/{sock.answerCount.total}
            </span>
          )}
          <span className="text-zinc-500 tabular-nums">
            在线 {sock.participants?.count ?? 0}
          </span>
          {isReviewing && reviewQuestionIndex !== null && (
            <span className="text-amber-300 text-sm font-medium">
              正在回看第 {reviewQuestionIndex + 1} 题（学生端保持当前状态）
            </span>
          )}
        </div>
      </div>

      {/* Main content */}
      <div className="flex-1 flex flex-col items-center justify-center gap-8 max-w-4xl mx-auto w-full">
        {nextQuestionHeading && (
          <div className="w-full max-w-3xl rounded-2xl border border-sky-500/30 bg-sky-500/10 px-5 py-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-sky-200/80">下一题</p>
            <p className="mt-2 text-lg text-sky-50">{nextQuestionHeading}</p>
          </div>
        )}

        {/* Question display (for QUESTION_OPEN, QUESTION_CLOSED) */}
        {displayQuestion && (((state === "QUESTION_OPEN" || state === "QUESTION_CLOSED") && !isReviewing) || (isReviewing && !displayReveal)) && (
          <>
            {/* Timer */}
            {state === "QUESTION_OPEN" && !isReviewing && (
              <Timer
                remainingSec={sock.remainingSec}
                totalSec={displayQuestion.timeLimitSec}
                size={140}
              />
            )}
            {state === "QUESTION_CLOSED" && !isReviewing && (
              <div className="text-amber-400 text-2xl font-bold">时间到</div>
            )}
            {isReviewing && (
              <div className="text-amber-300 text-lg font-semibold">回看模式</div>
            )}

            {/* Question text */}
            <QuizHtml
              className="quiz-html text-2xl lg:text-3xl text-white text-center leading-relaxed max-w-3xl"
              html={displayQuestion.text}
            />

            <div className={`selection-mode-chip ${displayQuestion.questionType === "open_response" || displayQuestion.allowsMultiple ? "selection-mode-chip-multi" : "selection-mode-chip-single"}`}>
              {displayQuestionModeText}
            </div>

            {displayQuestion.questionType === "open_response" ? (
              <OpenResponseList
                responses={liveOpenResponses}
                title={state === "QUESTION_CLOSED" ? "已提交作答" : "实时作答"}
              />
            ) : (
              (() => {
                const dist = state === "QUESTION_CLOSED" && !isReviewing ? sock.distribution?.distribution : null;
                const totalResponses = sock.answerCount?.submitted ?? 0;
                const maxCount = dist ? Math.max(1, ...Object.values(dist)) : 0;
                return (
                  <div className={`w-full max-w-2xl ${dist ? "space-y-3" : "grid grid-cols-1 sm:grid-cols-2 gap-3"}`}>
                    {displayQuestion.options.map((opt) => {
                      const count = dist?.[opt.label] ?? 0;
                      const pct = maxCount > 0 ? (count / maxCount) * 100 : 0;
                      const pctOfTotal = totalResponses > 0 ? Math.round((count / totalResponses) * 100) : 0;
                      return (
                        <div key={opt.label} className="relative rounded-xl border border-zinc-700 bg-zinc-800 overflow-hidden">
                          {dist && (
                            <div
                              className="bar-fill absolute inset-0 bg-indigo-500/30 rounded-xl"
                              style={{ width: `${Math.max(pct, 2)}%` }}
                            />
                          )}
                          <div className="relative flex items-center gap-3 px-5 py-4">
                            <span className={`bg-zinc-700 text-zinc-300 font-mono font-bold w-9 h-9 flex items-center justify-center shrink-0 text-lg ${displayQuestion.allowsMultiple ? "rounded-lg" : "rounded-full"}`}>
                              {opt.label}
                            </span>
                            <QuizHtml className="quiz-html text-zinc-200 text-lg flex-1" html={opt.text} as="span" />
                            {dist && count > 0 && (
                              <span className="text-sm font-semibold tabular-nums text-zinc-300 shrink-0">
                                {count} ({pctOfTotal}%)
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()
            )}
          </>
        )}

        {/* Reveal view */}
        {displayReveal && (((state === "REVEAL" && displayQuestion && !isReviewing) || (isReviewing && displayQuestion))) && (
          <>
            <QuizHtml
              className={`quiz-html text-center leading-relaxed max-w-3xl ${isReviewing ? "text-2xl lg:text-3xl text-white" : "text-xl lg:text-2xl text-zinc-300"}`}
              html={displayQuestion.text}
            />

            {displayQuestion.questionType === "open_response" ? (
              <OpenResponseList responses={revealOpenResponses} title="作答内容" emptyLabel="没有提交的作答。" />
            ) : showDetailedRevealChoices && (() => {
              const dist = displayReveal.distribution;
              const maxCount = Math.max(1, ...Object.values(dist));
              const totalSelections = Object.values(dist).reduce((sum, c) => sum + c, 0);
              return (
                <div className="w-full max-w-2xl space-y-2">
                  {displayQuestion.options.map((opt) => {
                    const isCorrect = displayReveal.correctOptions.includes(opt.label);
                    const count = dist[opt.label] ?? 0;
                    const pct = maxCount > 0 ? (count / maxCount) * 100 : 0;
                    const pctOfTotal = totalSelections > 0 ? Math.round((count / totalSelections) * 100) : 0;

                    const borderClass = displayReveal.isPoll
                      ? "border-zinc-800"
                      : isCorrect
                        ? "border-emerald-500/60"
                        : "border-zinc-800";
                    const barColor = displayReveal.isPoll
                      ? "bg-indigo-500/30"
                      : isCorrect
                        ? "bg-emerald-500/25"
                        : "bg-zinc-600/25";
                    const markerClass = displayReveal.isPoll
                      ? "bg-zinc-700 text-zinc-300"
                      : isCorrect
                        ? "bg-emerald-600 text-white"
                        : "bg-zinc-700 text-zinc-300";
                    const textClass = displayReveal.isPoll
                      ? "text-zinc-200"
                      : isCorrect
                        ? "text-emerald-100"
                        : "text-zinc-200";

                    return (
                      <div
                        key={opt.label}
                        className={`relative rounded-xl border bg-zinc-900/60 overflow-hidden ${borderClass}`}
                      >
                        <div
                          className={`bar-fill absolute inset-0 rounded-xl ${barColor}`}
                          style={{ width: `${Math.max(pct, 2)}%` }}
                        />
                        <div className="relative flex items-center gap-3 px-4 py-3">
                          <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 font-mono font-bold text-sm ${markerClass}`}>
                            {opt.label}
                          </span>
                          <QuizHtml className={`quiz-html pt-0.5 flex-1 ${textClass}`} html={opt.text} as="span" />
                          {count > 0 && (
                            <span className={`text-sm font-semibold tabular-nums shrink-0 ${isCorrect && !displayReveal.isPoll ? "text-emerald-300" : "text-zinc-300"}`}>
                              {count} ({pctOfTotal}%)
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {displayReveal.explanation && (
              <div className="bg-emerald-900/30 border border-emerald-700/50 rounded-xl p-6 max-w-2xl w-full">
                <h3 className="text-emerald-400 font-semibold mb-2">解析</h3>
                <p className="text-emerald-100 text-lg leading-relaxed">{displayReveal.explanation}</p>
              </div>
            )}
          </>
        )}

        {/* Leaderboard view */}
        {state === "LEADERBOARD" && !isReviewing && (
          <div className="w-full">
            <h2 className="text-2xl font-bold text-white text-center mb-6">
              {quizLabel ? `${quizLabel.toUpperCase()} 排行榜` : "排行榜"}
            </h2>
            <Leaderboard
              entries={sock.leaderboard}
              totalQuestions={sock.totalQuestions ?? totalQuestionsInQuiz}
              maxRows={10}
            />
          </div>
        )}
      </div>

      {/* Error */}
      {errorMsg && (
        <div className="bg-red-900/50 border border-red-700 text-red-200 px-4 py-3 rounded-xl text-center mt-4">
          {errorMsg}
        </div>
      )}

      {restoreNotice && (
        <div className="bg-emerald-900/40 border border-emerald-700 text-emerald-100 px-4 py-3 rounded-xl text-center mt-4 text-sm">
          {restoreNotice}
        </div>
      )}

      {/* Control bar (sticky bottom) */}
      <div className="sticky bottom-0 bg-[#0f1117]/90 backdrop-blur-sm border-t border-zinc-800 py-4 -mx-6 px-6 lg:-mx-10 lg:px-10 mt-8">
        <div className="flex items-center justify-center gap-4 flex-wrap">
          {!isReviewing && latestPriorReveal !== undefined && (
            <button
              onClick={() => setReviewQuestionIndex(latestPriorReveal)}
              className="bg-zinc-700 hover:bg-zinc-600 text-white font-semibold py-3 px-8 rounded-xl transition-colors"
            >
              回看上一题
            </button>
          )}
          {isReviewing && reviewQuestionIndex !== null && (
            <button
              onClick={() => {
                const idx = availableRevealIndices.findIndex((v) => v === reviewQuestionIndex);
                if (idx > 0) setReviewQuestionIndex(availableRevealIndices[idx - 1]);
              }}
              disabled={availableRevealIndices.findIndex((v) => v === reviewQuestionIndex) <= 0}
              className="bg-zinc-700 hover:bg-zinc-600 disabled:bg-zinc-800 disabled:text-zinc-500 text-white font-semibold py-3 px-8 rounded-xl transition-colors"
            >
              上一题
            </button>
          )}
          {isReviewing && reviewQuestionIndex !== null && (
            <button
              onClick={() => {
                const idx = availableRevealIndices.findIndex((v) => v === reviewQuestionIndex);
                if (idx >= 0 && idx < availableRevealIndices.length - 1) setReviewQuestionIndex(availableRevealIndices[idx + 1]);
              }}
              disabled={availableRevealIndices.findIndex((v) => v === reviewQuestionIndex) >= availableRevealIndices.length - 1}
              className="bg-zinc-700 hover:bg-zinc-600 disabled:bg-zinc-800 disabled:text-zinc-500 text-white font-semibold py-3 px-8 rounded-xl transition-colors"
            >
              下一题
            </button>
          )}
          {isReviewing && (
            <button
              onClick={() => setReviewQuestionIndex(null)}
              className="bg-zinc-700 hover:bg-zinc-600 text-white font-semibold py-3 px-8 rounded-xl transition-colors"
            >
              返回现场
            </button>
          )}
          {!isReviewing && canClose && (
            <button
              onClick={() => onAction(() => closeQuestion(sessionId), "关闭题目")}
              disabled={loading}
              className="bg-amber-600 hover:bg-amber-500 disabled:bg-zinc-700 text-white font-semibold py-3 px-8 rounded-xl transition-colors"
            >
              关闭本题
            </button>
          )}
          {!isReviewing && canReveal && (
            <button
              onClick={() => onAction(() => revealAnswer(sessionId), "公布结果")}
              disabled={loading}
              className="bg-indigo-600 hover:bg-indigo-500 disabled:bg-zinc-700 text-white font-semibold py-3 px-8 rounded-xl transition-colors"
            >
              {liveRevealActionLabel}
            </button>
          )}
          {!isReviewing && canNext && (
            <button
              onClick={() => onAction(() => nextQuestion(sessionId), "下一题")}
              disabled={loading}
              className="bg-emerald-600 hover:bg-emerald-500 disabled:bg-zinc-700 text-white font-semibold py-3 px-8 rounded-xl transition-colors"
            >
              下一题
            </button>
          )}
          {!isReviewing && canShowLeaderboard && (
            <button
              onClick={() => onAction(() => showLeaderboard(sessionId), "排行榜")}
              disabled={loading}
              className="bg-purple-600 hover:bg-purple-500 disabled:bg-zinc-700 text-white font-semibold py-3 px-8 rounded-xl transition-colors"
            >
              显示排行榜
            </button>
          )}
          {!isReviewing && state === "LEADERBOARD" && (
            <button
              onClick={() => {
                if (isFinalQuestion) {
                  setReviewQuestionIndex(liveQuestionIndex);
                  return;
                }
                onAction(() => hideLeaderboard(sessionId), "继续测验");
              }}
              disabled={loading}
              className="bg-zinc-700 hover:bg-zinc-600 disabled:bg-zinc-700 text-white font-semibold py-3 px-8 rounded-xl transition-colors"
            >
              返回测验
            </button>
          )}
          {!isReviewing && state === "LEADERBOARD" && (
            <button
              onClick={() => onAction(() => endSession(sessionId), "结束会话")}
              disabled={loading}
              className="bg-red-600 hover:bg-red-500 disabled:bg-zinc-700 text-white font-semibold py-3 px-8 rounded-xl transition-colors"
            >
              结束会话
            </button>
          )}
        </div>
      </div>

      {accessInfo && sessionCode && (
        <div className="fixed top-4 right-4 z-20 bg-white text-zinc-900 rounded-xl shadow-xl border border-zinc-200 p-3 w-40">
          {accessInfo.qrCodeDataUrl && (
            <img
              src={accessInfo.qrCodeDataUrl}
              alt="加入二维码"
              className="w-full h-auto rounded-lg"
            />
          )}
          <p className="text-[11px] text-zinc-500 mt-2 uppercase tracking-wide">会话码</p>
          <p className="font-mono text-xl font-bold tracking-[0.12em]">{sessionCode}</p>
          <p className="text-[11px] text-zinc-500 mt-1">在线 {sock.participants?.count ?? 0}</p>
          {accessInfo.presentationUrl && (
            <a
              href={accessInfo.presentationUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 block text-[10px] font-semibold uppercase tracking-[0.18em] text-indigo-600 hover:text-indigo-500"
            >
              演示视图
            </a>
          )}
        </div>
      )}
    </div>
  );
}
