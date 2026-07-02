import { useState } from "react";
import clsx from "clsx";

interface Props {
  isLive: boolean;
  onToggle: (newValue: boolean) => Promise<void>;
}

export function KillSwitch({ isLive, onToggle }: Props) {
  const [pending, setPending] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const handleClick = () => {
    if (!isLive) {
      setShowConfirm(true);
    } else {
      handleConfirm();
    }
  };

  const handleConfirm = async () => {
    setShowConfirm(false);
    setPending(true);
    try {
      await onToggle(!isLive);
    } finally {
      setPending(false);
    }
  };

  return (
    <div
      className={clsx(
        "cyber-panel flex flex-col items-center justify-center gap-4 p-5 relative",
        isLive ? "cyber-panel-amber" : ""
      )}
      style={
        isLive
          ? { boxShadow: "0 0 24px #d2992225, inset 0 0 24px #d2992210" }
          : {}
      }
    >
      {/* Mode indicator */}
      <div className="flex items-center gap-2.5">
        <div
          className={clsx(
            "w-3.5 h-3.5 rounded-full",
            isLive ? "bg-cyber-amber animate-pulse" : "bg-cyber-green animate-pulse-green"
          )}
        />
        <span
          className={clsx(
            "font-mono text-base font-bold tracking-widest uppercase",
            isLive ? "neon-amber" : "neon-green"
          )}
        >
          {isLive ? "⚡ LIVE TRADING" : "◉ PAPER SIM"}
        </span>
      </div>

      <p className="text-[13px] font-mono text-cyber-muted text-center max-w-[200px] leading-relaxed">
        {isLive
          ? "Real funds at risk. All signals execute on exchange."
          : "Virtual balance. No real orders placed."}
      </p>

      {/* Master Toggle */}
      <button
        disabled={pending}
        onClick={handleClick}
        className={clsx(
          "relative w-16 h-8 rounded-full border-2 transition-all duration-300 focus:outline-none",
          isLive
            ? "bg-cyber-amber/20 border-cyber-amber shadow-cyber-amber"
            : "bg-cyber-green/20 border-cyber-green shadow-cyber-green",
          pending && "opacity-50 cursor-wait"
        )}
        aria-label="Toggle trading mode"
      >
        <div
          className={clsx(
            "absolute top-1 w-5 h-5 rounded-full transition-all duration-300",
            isLive ? "left-8 bg-cyber-amber" : "left-1 bg-cyber-green"
          )}
        />
      </button>

      <span className="text-[12px] font-mono text-cyber-muted">
        {isLive ? "Click to return to PAPER mode" : "Click to enable LIVE mode"}
      </span>

      {/* Confirmation dialog */}
      {showConfirm && (
        <div className="absolute inset-0 flex items-center justify-center bg-cyber-bg/90 backdrop-blur-sm z-20 rounded-md">
          <div className="cyber-panel cyber-panel-amber p-6 flex flex-col items-center gap-4 max-w-[220px]">
            <span className="neon-amber font-mono font-bold text-sm tracking-widest uppercase">
              ⚠ Warning
            </span>
            <p className="text-[13px] font-mono text-cyber-text text-center leading-relaxed">
              Enabling LIVE mode will execute real trades using your exchange API keys. Are you sure?
            </p>
            <div className="flex gap-3">
              <button
                onClick={handleConfirm}
                className="px-4 py-1.5 text-[12px] font-mono font-bold border border-cyber-amber text-cyber-amber bg-cyber-amber/10 rounded hover:bg-cyber-amber/20 transition-colors"
              >
                CONFIRM
              </button>
              <button
                onClick={() => setShowConfirm(false)}
                className="px-4 py-1.5 text-[12px] font-mono border border-cyber-border text-cyber-muted rounded hover:border-cyber-muted transition-colors"
              >
                CANCEL
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
