import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Star } from "lucide-react";
import { auth } from "../firebase";
import { useWallet } from "../WalletContext";
import "./RatingModal.css";

const STAR_LABELS = ["", "Poor", "Fair", "Good", "Very Good", "Excellent"];
const MAX_REVIEW_LENGTH = 500;

/**
 * RatingModal â€” Submit a star rating + written review for a completed job.
 *
 * Props:
 *  - isOpen       : boolean
 *  - onClose      : fn()
 *  - jobId        : string/number â€” the completed job ID
 *  - jobTitle     : string â€” title of the job
 *  - targetWallet : string â€” wallet address of person being reviewed
 *  - role         : "client" | "freelancer" â€” the role of the person submitting the review
 *  - onSuccess    : fn() â€” called after successful submission
 */
export default function RatingModal({
  isOpen,
  onClose,
  jobId,
  jobTitle,
  targetWallet,
  role = "client",
  onSuccess,
}) {
  useWallet();
  const [rating, setRating] = useState(0);
  const [hoveredStar, setHoveredStar] = useState(0);
  const [review, setReview] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  const resetState = () => {
    setRating(0);
    setHoveredStar(0);
    setReview("");
    setSubmitting(false);
    setSubmitted(false);
    setError("");
  };

  const handleClose = () => {
    resetState();
    onClose?.();
  };

  const handleSubmit = async () => {
    if (rating === 0) {
      setError("Please select a star rating.");
      return;
    }
    if (review.trim().length < 10) {
      setError("Review must be at least 10 characters.");
      return;
    }

    setError("");
    setSubmitting(true);

    try {
      const user = auth?.currentUser;
      if (!user) throw new Error("Authenticated session required. Please reconnect your wallet.");
      const token = await user.getIdToken();
      const server = (process.env.REACT_APP_AUTH_SERVER_URL || "").trim();
      const res = await fetch(`${server}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jobId: String(jobId), rating, review: review.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || "Failed to submit review. Please try again.");
        setSubmitting(false);
        return;
      }

      setSubmitted(true);
      setTimeout(() => {
        handleClose();
        onSuccess?.();
      }, 1500);
    } catch (err) {
      console.error("Review submission error:", err);
      setError(err?.message || "Failed to submit review. Please try again.");
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="rating-modal-overlay" onClick={handleClose}>
        <motion.div
          className="rating-modal-card"
          onClick={(e) => e.stopPropagation()}
          initial={{ opacity: 0, y: 24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 24, scale: 0.96 }}
          transition={{ duration: 0.3 }}
        >
          {submitted ? (
            /* â”€â”€ Success State â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
            <div className="rating-success-container">
              <div className="rating-success-icon">âœ…</div>
              <h3 className="rating-success-title">Review Submitted!</h3>
              <p className="rating-success-subtitle">
                Your review has been recorded and verified against trusted job completion records.
              </p>
            </div>
          ) : (
            <>
              {/* â”€â”€ Header â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
              <div className="rating-modal-header">
                <div>
                  <h2 className="rating-modal-title">Leave a Review</h2>
                  <p className="rating-modal-subtitle">
                    Rate your experience as {role === "client" ? "a client" : "a freelancer"}
                  </p>
                </div>
                <button className="rating-modal-close" onClick={handleClose}>
                  <X size={18} />
                </button>
              </div>

              {/* â”€â”€ Job Info â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
              <div className="rating-modal-job-info">
                <div className="rating-modal-job-icon">ðŸ’¼</div>
                <div>
                  <div className="rating-modal-job-title">
                    {jobTitle || `Job #${jobId}`}
                  </div>
                  <div className="rating-modal-job-meta">
                    Reviewing: {targetWallet?.slice(0, 6)}...{targetWallet?.slice(-4)}
                  </div>
                </div>
              </div>

              {/* â”€â”€ Stars â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
              <div className="rating-stars-section">
                <div className="rating-stars-label">Your Rating</div>
                <div className="rating-stars-container">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <Star
                      key={star}
                      size={36}
                      className={`rating-star ${star <= rating ? "active" : ""} ${
                        star <= (hoveredStar || rating)
                          ? "rating-star-filled"
                          : "rating-star-empty"
                      }`}
                      fill={star <= (hoveredStar || rating) ? "#f59e0b" : "none"}
                      stroke={star <= (hoveredStar || rating) ? "#f59e0b" : "currentColor"}
                      onClick={() => setRating(star)}
                      onMouseEnter={() => setHoveredStar(star)}
                      onMouseLeave={() => setHoveredStar(0)}
                    />
                  ))}
                </div>
                <div className="rating-label-text">
                  {STAR_LABELS[hoveredStar || rating] || "Select a rating"}
                </div>
              </div>

              {/* â”€â”€ Written Review â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
              <div className="rating-textarea-group">
                <label className="rating-textarea-label">Written Review</label>
                <textarea
                  className="rating-textarea"
                  placeholder="Share your experience working with this person..."
                  value={review}
                  onChange={(e) => {
                    if (e.target.value.length <= MAX_REVIEW_LENGTH) {
                      setReview(e.target.value);
                    }
                  }}
                  maxLength={MAX_REVIEW_LENGTH}
                />
                <div className="rating-char-count">
                  {review.length}/{MAX_REVIEW_LENGTH}
                </div>
              </div>

              {/* â”€â”€ Blockchain Notice â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
              <div className="rating-blockchain-notice">
                <span className="rating-blockchain-notice-icon">ðŸ”—</span>
                <span>
                  Reviews are verified against trusted job completion records and <strong>cannot be modified or deleted</strong> once submitted.
                </span>
              </div>

              {/* â”€â”€ Error Message â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
              {error && (
                <div style={{
                  padding: "10px 14px",
                  background: "rgba(239,68,68,0.1)",
                  border: "1px solid rgba(239,68,68,0.25)",
                  borderRadius: "10px",
                  color: "#f87171",
                  fontSize: "0.82rem",
                  marginBottom: "16px",
                }}>
                  {error}
                </div>
              )}

              {/* â”€â”€ Actions â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
              <div className="rating-modal-actions">
                <button className="rating-btn-cancel" onClick={handleClose}>
                  Cancel
                </button>
                <button
                  className="rating-btn-submit"
                  onClick={handleSubmit}
                  disabled={submitting || rating === 0}
                >
                  {submitting ? (
                    <span className="rating-btn-loading">
                      <span className="rating-btn-spinner" />
                      Submitting...
                    </span>
                  ) : (
                    `Submit Review (${rating > 0 ? "â˜…".repeat(rating) : "â€”"})`
                  )}
                </button>
              </div>
            </>
          )}
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
