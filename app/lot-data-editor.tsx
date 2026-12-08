import { useId, useState } from 'react';
import type { FormEvent, HTMLAttributes } from 'react';
import type { AgencyFields, StationFields } from './lot-data';
import { stationDataIssues } from './organizer';
import type { ParsedStation } from './organizer';
import { SlideSwitch } from './slide-switch';

type Field<T> = { key: keyof T; label: string; placeholder?: string; required?: boolean; inputMode?: HTMLAttributes<HTMLInputElement>['inputMode'] };
type EditorOptions<T> = { revision: number; busy: boolean; onSave: (fields: T, revision: number) => Promise<boolean> };

const agencyFields: Field<AgencyFields>[] = [
  { key: 'agencyCode', label: 'Código de agencia', placeholder: '539' },
  { key: 'agencyName', label: 'Nombre de agencia' },
];
const stationFields: Field<StationFields>[] = [
  { key: 'label', label: 'Nombre de carpeta', placeholder: 'CAJA 1', required: true },
  { key: 'ip', label: 'Dirección IP', placeholder: '192.168.1.10', inputMode: 'decimal' },
  { key: 'serial', label: 'No. de serie' },
  { key: 'datamatrix', label: 'Código DATAMATRIX / inventario' },
];

function DataEditor<T extends Record<keyof T, string>>({ initial, revision, busy, onSave, fields, label, validation }: EditorOptions<T> & {
  initial: T; fields: Field<T>[]; label: string;
  validation?: (fields: T) => { field: string; message: string }[];
}) {
  const id = useId();
  const [draft, setDraft] = useState<{ fields: T; revision: number }>();
  const issues = draft ? validation?.(draft.fields) ?? [] : [];

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft && await onSave(draft.fields, draft.revision)) setDraft(undefined);
  }

  return <div>
    <SlideSwitch label="Editar datos" accessibleLabel={label} checked={Boolean(draft)} controls={id} disabled={busy}
      onChange={() => setDraft(draft ? undefined : { fields: initial, revision })} />
    <div id={id} hidden={!draft}>
      {draft && <form onSubmit={save} className="mt-3 rounded-xl border border-[#e5e2da] bg-[#faf9f6] p-3">
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
          <legend className="sr-only">{label}</legend>
          {fields.map(({ key, label, placeholder, required, inputMode }) => <label key={String(key)} className="field-label">
            {label}
            <input className="data-input" value={draft.fields[key]} placeholder={placeholder} inputMode={inputMode}
              maxLength={240} required={required} aria-invalid={issues.some((issue) => issue.field === key)}
              onChange={(event) => setDraft({ ...draft, fields: { ...draft.fields, [key]: event.target.value } })} />
          </label>)}
        </fieldset>
        {issues.length > 0 && <ul className="mt-3 space-y-1 text-xs leading-5 text-[#795410]">
          {issues.map((issue) => <li key={issue.field}>{issue.message}</li>)}
        </ul>}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-[#d7193f] px-3 text-sm font-bold text-white hover:bg-[#b91435] disabled:opacity-50">Guardar datos</button>
          <button type="button" disabled={busy} onClick={() => setDraft(undefined)} className="min-h-11 rounded-lg border border-[#d8d6cf] bg-white px-3 text-sm font-bold disabled:opacity-50">Cancelar</button>
        </div>
      </form>}
    </div>
  </div>;
}

export function LotAgencyEditor({ agencyCode, agencyName, ...options }: AgencyFields & EditorOptions<AgencyFields>) {
  return <DataEditor label="Editar datos de agencia" fields={agencyFields} initial={{ agencyCode, agencyName }} {...options} />;
}

export function LotStationEditor({ station, ...options }: { station: ParsedStation } & EditorOptions<StationFields>) {
  const { label, ip, serial, datamatrix, nameMissing } = station;
  return <DataEditor label={`Editar datos de ${label || 'caja'}`} fields={stationFields} initial={{ label, ip, serial, datamatrix }} {...options}
    validation={(fields) => stationDataIssues({ ...fields, nameMissing: nameMissing && fields.label.trim().toUpperCase() === label })} />;
}
