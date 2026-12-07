import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { MasterDoctor } from '../types/handover';
import { searchActiveMasterDoctors } from '../utils/masterDoctors';

interface DoctorAutocompleteInputProps {
  value: string;
  onChange: (value: string) => void;
  onSelectDoctor?: (doctor: MasterDoctor) => void;
  onSubmitEnterWithoutSelection?: () => void;
  doctors: MasterDoctor[];
  placeholder?: string;
  id?: string;
  ariaLabel?: string;
  maxResults?: number;
}

function renderHighlightedText(text: string, query: string): React.ReactNode {
  const cleanQuery = query.trim();
  if (!cleanQuery) return text;
  const lowerText = text.toLowerCase();
  const lowerQuery = cleanQuery.toLowerCase();
  const matchIdx = lowerText.indexOf(lowerQuery);
  if (matchIdx === -1) return text;

  const before = text.slice(0, matchIdx);
  const match = text.slice(matchIdx, matchIdx + cleanQuery.length);
  const after = text.slice(matchIdx + cleanQuery.length);

  return (
    <>
      {before}
      <mark className="bg-teal-100 text-teal-950 rounded-xs px-0.5 font-semibold">
        {match}
      </mark>
      {after}
    </>
  );
}

export const DoctorAutocompleteInput: React.FC<DoctorAutocompleteInputProps> = ({
  value,
  onChange,
  onSelectDoctor,
  onSubmitEnterWithoutSelection,
  doctors,
  placeholder = 'Ketik nama atau spesialisasi dokter...',
  id,
  ariaLabel,
  maxResults = 16,
}) => {
  const generatedId = useId();
  const inputId = id || generatedId;
  const listboxId = `${inputId}-listbox`;
  const containerRef = useRef<HTMLDivElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);

  const results = useMemo(
    () => searchActiveMasterDoctors(doctors, value, maxResults),
    [doctors, value, maxResults]
  );

  useEffect(() => {
    setHighlightedIndex(results.length > 0 ? 0 : -1);
  }, [value, results.length]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, []);

  const handleChoose = (doctor: MasterDoctor) => {
    onChange(doctor.fullName);
    onSelectDoctor?.(doctor);
    setIsOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setHighlightedIndex(results.length > 0 ? 0 : -1);
        return;
      }
      if (results.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % results.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setHighlightedIndex(results.length > 0 ? results.length - 1 : -1);
        return;
      }
      if (results.length > 0) {
        setHighlightedIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
      }
      return;
    }

    if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault();
        setIsOpen(false);
      }
      return;
    }

    if (e.key === 'Enter') {
      if (isOpen && highlightedIndex >= 0 && results[highlightedIndex]) {
        e.preventDefault();
        handleChoose(results[highlightedIndex]);
      } else if (onSubmitEnterWithoutSelection) {
        e.preventDefault();
        setIsOpen(false);
        onSubmitEnterWithoutSelection();
      }
    }
  };

  return (
    <div ref={containerRef} className="relative flex-1 min-w-0">
      <div className="relative">
        <Search
          className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-label={ariaLabel}
          autoComplete="off"
          value={value}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="w-full min-h-[44px] pl-9 pr-9 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700"
        />
        {value && (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Bersihkan nama dokter"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onChange('');
              setIsOpen(true);
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1.5 z-50 rounded-xl border border-slate-200 bg-white shadow-lg overflow-hidden"
        >
          <div className="px-3 py-1.5 border-b border-slate-100 bg-slate-50 flex items-center justify-between text-[11px] text-slate-500">
            <span>MASTER_DOKTER (Aktif)</span>
            <span className="font-mono tabular-nums">
              {results.length} hasil
            </span>
          </div>

          {results.length === 0 ? (
            <div className="px-3.5 py-3 text-xs text-slate-500">
              Tidak ditemukan dokter aktif untuk kata kunci "{value.trim()}".
            </div>
          ) : (
            <ul className="max-h-64 overflow-y-auto divide-y divide-slate-100">
              {results.map((doc, idx) => {
                const isActive = idx === highlightedIndex;
                return (
                  <li
                    key={doc.id}
                    role="option"
                    aria-selected={isActive}
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleChoose(doc);
                      }}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      className={`w-full min-h-[48px] px-3.5 py-2 text-left transition-colors cursor-pointer ${
                        isActive ? 'bg-teal-50/80' : 'hover:bg-slate-50'
                      }`}
                    >
                      <span className="block text-sm font-semibold text-slate-900 leading-snug">
                        {renderHighlightedText(doc.fullName, value)}
                      </span>
                      <span className="block text-xs text-slate-500 mt-0.5">
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {doc.doctorCode}
                        </span>
                        <span className="mx-1.5 text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span>{renderHighlightedText(doc.specialty, value)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
