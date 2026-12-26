import {
  Alert24Regular,
  Checkmark24Regular,
  DismissRegular,
  Info24Regular,
} from "@fluentui/react-icons";
import { useApp } from "../state";

export function Toasts() {
  const { toasts, dismissToast } = useApp();

  return (
    <div className="toast-viewport" aria-live="polite">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`toast toast-${toast.intent}`}
          role={toast.intent === "error" ? "alert" : "status"}
        >
          <span className="toast-icon" aria-hidden="true">
            {toast.intent === "error" ? (
              <Alert24Regular />
            ) : toast.intent === "success" ? (
              <Checkmark24Regular />
            ) : (
              <Info24Regular />
            )}
          </span>
          <span className="toast-message">{toast.message}</span>
          <button
            type="button"
            className="toast-close"
            aria-label="关闭通知"
            onClick={() => dismissToast(toast.id)}
          >
          <DismissRegular />
          </button>
        </div>
      ))}
    </div>
  );
}
