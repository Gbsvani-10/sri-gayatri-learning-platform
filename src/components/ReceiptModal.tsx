import { Printer, X } from 'lucide-react';
import { formatINR, formatTimestampDate } from '../lib/constants';
import { BrandCrest } from './BrandMark';
import type { FeePaymentRecord } from '../lib/types';

export function ReceiptModal({
  payment,
  onClose,
}: {
  payment: FeePaymentRecord;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-7 shadow-xl">
        <div className="flex items-start justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="flex items-center gap-3">
            <BrandCrest className="w-9 h-9" />
            <div>
              <h2 className="font-display text-lg font-semibold text-[#0B1F3A]">
                Sri Gayatri Tuition Center
              </h2>
              <p className="text-xs text-slate-500">Official Fee Receipt</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 no-print cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <dl className="py-5 space-y-3 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Receipt Number</dt>
            <dd className="font-mono font-medium text-[#0B1F3A]">{payment.receiptNumber}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Student Name</dt>
            <dd className="font-medium text-slate-900">{payment.studentName}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Payment Method</dt>
            <dd className="capitalize text-slate-900">{payment.method.replace('_', ' ')}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Reference ID</dt>
            <dd className="font-mono text-xs text-slate-700">{payment.referenceId}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Date Recorded</dt>
            <dd className="font-mono text-slate-700">{formatTimestampDate(payment.createdAt)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-slate-500">Verification Status</dt>
            <dd className="font-medium capitalize text-slate-900">
              {payment.status.replace('_', ' ')}
            </dd>
          </div>
          <div className="pt-4 mt-2 border-t border-slate-200 flex justify-between gap-4 items-baseline">
            <dt className="font-semibold text-[#0B1F3A]">Amount</dt>
            <dd className="font-mono text-xl font-semibold text-[#0B1F3A] tabular-nums">
              {formatINR(payment.amount)}
            </dd>
          </div>
        </dl>

        {payment.notes && (
          <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-3 mb-5">
            {payment.notes}
          </p>
        )}

        <div className="flex items-center justify-end gap-3 no-print">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#0B1F3A] text-white rounded-lg hover:bg-[#1A3A68] cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Print Receipt</span>
          </button>
        </div>
      </div>
    </div>
  );
}
