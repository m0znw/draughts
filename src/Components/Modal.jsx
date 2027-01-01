import React, { useEffect, useRef, useId } from 'react';
import { createPortal } from 'react-dom';
import { motion as Motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { X } from 'lucide-react';
import { audioManager } from '../platform/audio/audioEngine';
import { useI18n } from '../platform/i18n/i18n';

const Modal = ({
  isOpen,
  onClose,
  title,
  description,
  children,
  size = 'md',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const { t, label, notice } = useI18n();
  const id = useId();
  const dialogRef = useRef(null);
  const closeRef = useRef(onClose);
  const wasOpen = useRef(false);

  useEffect(() => { closeRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (wasOpen.current !== isOpen) {
      audioManager.play(isOpen ? 'modalOpen' : 'modalClose');
      wasOpen.current = isOpen;
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        closeRef.current?.();
      }
      if (event.key === 'Tab') {
        const elements = [...(dialogRef.current?.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]'
        ) || [])];
        if (!elements.length) return;
        if (!dialogRef.current?.contains(document.activeElement)) {
          event.preventDefault(); elements[0].focus();
        } else if (event.shiftKey && document.activeElement === elements[0]) {
          event.preventDefault(); elements.at(-1).focus();
        } else if (!event.shiftKey && document.activeElement === elements.at(-1)) {
          event.preventDefault(); elements[0].focus();
        }
      }
    };

    const previousFocus = document.activeElement;
    const initialFocus = dialogRef.current?.querySelector('input:not([disabled]), textarea:not([disabled]), select:not([disabled])')
      || dialogRef.current?.querySelector('button');
    initialFocus?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [isOpen]);

  const handleBackdropClick = (event) => {
    if (event.target === event.currentTarget) {
      onClose?.();
    }
  };

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <Motion.div
          className="modal-backdrop"
          onClick={handleBackdropClick}
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={prefersReducedMotion ? undefined : { opacity: 0 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        >
          <Motion.div
            ref={dialogRef}
            className={`modal-panel modal-panel--${size}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? id + '-title' : undefined}
            aria-describedby={description ? id + '-description' : undefined}
            initial={
              prefersReducedMotion
                ? false
                : { opacity: 0, y: 18, scale: 0.97 }
            }
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              prefersReducedMotion
                ? undefined
                : { opacity: 0, y: 12, scale: 0.98 }
            }
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="modal-panel__edge-glow" aria-hidden="true" />

            <button
              type="button"
              className="modal-close"
              onClick={onClose}
              aria-label={t('closeModal')}
            >
              <X size={18} strokeWidth={1.6} />
            </button>

            {(title || description) && (
              <div className="modal-header">
                {title && (
                  <h2 id={id + '-title'} className="modal-title">
                    {label(title)}
                  </h2>
                )}
                {description && (
                  <p id={id + '-description'} className="modal-description">
                    {notice(description)}
                  </p>
                )}
              </div>
            )}

            <div className="modal-body">{children}</div>
          </Motion.div>
        </Motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export default Modal;
