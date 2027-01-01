import Modal from '../../../Components/Modal';

// The owner supplies promotion choices and handles selection.
export default function PromotionModal({ isOpen = false, onClose, children }) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Pawn promotion" size="sm">
      {children}
    </Modal>
  );
}
