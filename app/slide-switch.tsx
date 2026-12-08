export function SlideSwitch({ label, accessibleLabel, checked, controls, onChange, disabled }: {
  label: string;
  accessibleLabel?: string;
  checked: boolean;
  controls?: string;
  onChange: () => void;
  disabled?: boolean;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={accessibleLabel || label} aria-controls={controls} disabled={disabled} onClick={onChange} className="slide-switch disabled:opacity-50">
      <span className="slide-switch-track" aria-hidden="true"><span /></span>
      <span>{label}</span>
    </button>
  );
}
