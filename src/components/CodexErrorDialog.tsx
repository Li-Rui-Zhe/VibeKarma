import { Copy, RefreshCw, X } from "lucide-react";
import { copyText } from "../lib/clipboard";
import { codexIssueGuide, parseCodexIssue } from "../lib/codexIssue";

interface CodexErrorDialogProps {
  message: string;
  notify: (message: string) => void;
  onOpenSettings: () => void;
  onRetry?: () => void;
  onRetryDiaries: () => void;
  failedDiaryCount: number;
  checking: boolean;
  updateControls: React.ReactNode;
  onClose: () => void;
}

export function CodexErrorDialog({ message, notify, onOpenSettings, onRetry, onRetryDiaries, failedDiaryCount, checking, updateControls, onClose }: CodexErrorDialogProps) {
  const issue = parseCodexIssue(message);
  const guide = codexIssueGuide(issue.kind);
  const onCopy = async () => {
    try {
      await copyText(issue.prompt);
      notify("已复制：请粘贴到 Codex 对话框并发送");
    } catch {
      notify("复制失败，请手动选择文本");
    }
  };
  return (
    <div className="dialog-backdrop dialog-backdrop--error" role="presentation">
      <section className="cli-error-dialog" role="alertdialog" aria-modal="true" aria-labelledby="cli-error-title">
        <header className="dialog-header">
          <div>
            <small>{issue.copyable ? "CODEX CLI" : "VIBEKARMA"}</small>
            <h2 id="cli-error-title">{guide.title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭错误信息" title="关闭">
            <X size={18} />
          </button>
        </header>
        <div className="cli-error-content">
          {issue.kind !== "updateFailure" && updateControls}
          {issue.kind === "updateFailure" ? (
            <p>可一键复制下方说明，发给 Codex 排查网络或安装路径。</p>
          ) : issue.copyable ? (
            <div className="cli-error-guide">
              <strong>{guide.action}</strong>
              <em>点击“复制解决提示”，粘贴到 Codex 对话框并发送。</em>
            </div>
          ) : (
            <div className="cli-error-guide cli-error-guide--internal">
              <strong>{guide.action}</strong>
            </div>
          )}
          {issue.kind !== "updateFailure" && <div className="cli-error-summary">
            <small>检测结果</small>
            <span>{issue.summary}</span>
          </div>}
          {issue.copyable && (
            <details className="cli-repair-prompt" open={issue.kind === "updateFailure"}>
              <summary>发给 Codex 的修复说明</summary>
              <textarea aria-label="可复制的修复说明" readOnly value={issue.prompt} onFocus={(event) => event.currentTarget.select()} />
            </details>
          )}
          {failedDiaryCount > 0 && (
            <p>有 {failedDiaryCount} 篇日记待重试。重启后仍能续写，届时会用原来的反馈和日记片段。</p>
          )}
          {issue.kind === "updateFailure" && (
            <details className="cli-repair-options">
              <summary>错误详情与更新选项</summary>
              <div className="cli-error-summary"><span>{issue.summary}</span></div>
              {updateControls}
            </details>
          )}
        </div>
        <footer className="dialog-actions">
          {onRetry && <button className="dialog-button dialog-button--quiet" type="button" onClick={onRetry} disabled={checking}>
            <RefreshCw size={15} />
            {checking ? "检测中…" : "重新检测"}
          </button>}
          {failedDiaryCount > 0 && (
            <button className="dialog-button dialog-button--quiet" type="button" onClick={onRetryDiaries} disabled={checking}>
              重试日记
            </button>
          )}
          {issue.copyable ? (
            <>
              <button className="dialog-button dialog-button--quiet" type="button" onClick={onOpenSettings}>
                打开设置
              </button>
              <button className="dialog-button dialog-button--primary" type="button" onClick={onCopy}>
                <Copy size={15} />
                复制解决提示
              </button>
            </>
          ) : null}
        </footer>
      </section>
    </div>
  );
}
