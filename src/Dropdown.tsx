import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

interface DropdownProps {
  label: string;
  icon: ReactNode;
  className: string;
  children: ReactNode;
}

export default function Dropdown({ label, icon, className, children }: DropdownProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: Event) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [open]);

  return (
    <div
      ref={container}
      className={`dropdown ${className}`}
      onKeyDown={event => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        className="dropdown-trigger"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {icon} <span>{label}</span> <ChevronDown size={15} />
      </button>
      {open && (
        <div className="dropdown-content" onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}
