export function TransferBar({ value }: { value: number }) {
  return (
    <div className="flex min-h-11 w-full items-center" role="progressbar" aria-label="Progreso" aria-valuenow={value ? Math.round(value) : undefined}>
      <div className="h-2 w-full overflow-hidden rounded-full bg-[#eee9e6]">
        <div className="transfer-fill h-full rounded-full" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

// Keep the last frame visible before restoring the controls.
export const showCompletion = () => new Promise<void>(resolve => window.setTimeout(resolve, 320));
