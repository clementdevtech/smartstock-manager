import { useEffect } from 'react';
import { X } from 'lucide-react';

const Modal = ({ isOpen, onClose, title, children, maxWidth = 'max-w-lg' }) => {
  useEffect(() => {
    if (isOpen) document.body.style.overflow = 'hidden';
    else document.body.style.overflow = 'auto';
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 p-2 backdrop-blur-sm animate-fadeIn sm:p-4">
      <div className="flex min-h-full items-center justify-center">
        <div
          className={`my-2 flex max-h-[calc(100dvh-1rem)] w-full ${maxWidth} flex-col overflow-hidden rounded-2xl bg-white shadow-2xl transition-all animate-slideUp dark:bg-gray-900`}
        >
          <div className="flex shrink-0 items-center justify-between border-b border-gray-100 p-4 dark:border-gray-700">
            <h2 className="min-w-0 text-lg font-semibold text-gray-800 dark:text-gray-100">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              className="ml-3 flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-red-500 dark:hover:bg-gray-800"
              aria-label="Close dialog"
            >
              <X size={22} />
            </button>
          </div>
          <div className="min-h-0 overflow-y-auto p-4 sm:p-6">{children}</div>
        </div>
      </div>
    </div>
  );
};

export default Modal;
