import React, { useState } from "react";
import { motion } from "framer-motion";
import { useWallet } from "../WalletContext";
import { signTransaction } from "../walletService";
import * as StellarSdk from "@stellar/stellar-sdk";
import { containerVariants, itemVariants, XLMIcon } from "../components/ProfilePage";
import "../App.css";
import "./PaymentPage.css";
import { NETWORK, NETWORK_PASSPHRASE } from "../constants";
import { useTheme } from "../context/ThemeContext";

export default function PaymentPage({ walletAddress, balance, setBalance, server }) {
  const { walletType } = useWallet();
  const { isDark } = useTheme();
  const [receiver, setReceiver] = useState("");
  const [amount, setAmount] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [txHash, setTxHash] = useState("");

  const sendPayment = async () => {
    setTxHash("");
    setStatus("");

    // --- Validations ---
    if (!receiver || !amount) {
      setStatus("Receiver and amount are required.");
      return;
    }
    if (parseFloat(amount) <= 0) {
      setStatus("Amount must be a positive number.");
      return;
    }
    if (parseFloat(balance) < parseFloat(amount)) {
      setStatus("Insufficient balance for this payment.");
      return;
    }
    if (!StellarSdk.StrKey.isValidEd25519PublicKey(receiver.trim())) {
      setStatus("Invalid receiver address.");
      return;
    }

    try {
      setLoading(true);
      setStatus("Checking destination account...");

      //  Step 1: Destination account exist check
      try {
        await server.loadAccount(receiver.trim());
      } catch {
        throw new Error("Destination account not found! Fund it first with at least 1 XLM.");
      }

      //  Step 2: Source account load
      setStatus("Loading your account...");
      const account = await server.loadAccount(walletAddress);

      //  Step 3: Amount - 7 decimal places, string format
      const fixedAmount = parseFloat(amount).toFixed(7);


      const FEE = "100000";

      setStatus("Building transaction...");
      const transaction = new StellarSdk.TransactionBuilder(account, {
        fee: FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(
          StellarSdk.Operation.payment({
            destination: receiver.trim(),
            asset: StellarSdk.Asset.native(),
            amount: fixedAmount,
          })
        )
        .setTimeout(300) //  300 seconds (5 minutes) timeout to prevent tx_too_late errors
        .build();

      //  Step 4: Sign
      setStatus("Please sign in your wallet...");
      const xdr = transaction.toXDR();
      console.log(" TX XDR built successfully");

      const signedXDR = await signTransaction(xdr, {
        walletType,
        network: NETWORK,
        networkPassphrase: NETWORK_PASSPHRASE,
      });

      if (!signedXDR) {
        setStatus("Transaction Cancelled by User.");
        setLoading(false);
        return;
      }

      //  Step 5: Handle both Freighter formats
      const signedXDRString =
        typeof signedXDR === "object" && signedXDR.signedTxXdr
          ? signedXDR.signedTxXdr
          : signedXDR;

      // Step 5: Submit directly to Horizon (fee bump causes 400 — user already signed)
      const signedTx = StellarSdk.TransactionBuilder.fromXDR(signedXDRString, NETWORK_PASSPHRASE);
      setStatus("Submitting transaction...");
      console.log("Submitting to Horizon...");
      const result = await server.submitTransaction(signedTx);
      console.log(" Success:", result.hash);

      setTxHash(result.hash);
      setStatus(`Payment Successful!`);

      //  Step 7: Refresh balance
      setTimeout(async () => {
        try {
          const updatedAccount = await server.loadAccount(walletAddress);
          const xlm = updatedAccount.balances.find((b) => b.asset_type === "native");
          setBalance(parseFloat(xlm.balance).toFixed(2));
        } catch (e) {
          console.error("Balance update failed:", e);
        }
      }, 2000);

      setReceiver("");
      setAmount("");

    } catch (e) {
      console.error(" Payment Error:", e);

      // Detailed error decode
      let errorMessage = "Transaction Failed. Please try again.";
      const message = (e?.message || "").toLowerCase();

      if (message.includes("rejected") || message.includes("declined") || message.includes("cancel")) {
        errorMessage = "Transaction Cancelled by User.";
      } else if (message.includes("destination account not found")) {
        errorMessage = "Error: Destination account not found. Fund it first!";
      } else if (e.response?.data) {
        const { title, extras } = e.response.data;
        const txCode = extras?.result_codes?.transaction;
        const opCode = extras?.result_codes?.operations?.[0];

        console.error(" Horizon error codes:", { txCode, opCode });

        if (txCode === "tx_insufficient_balance" || opCode === "op_underfunded") {
          errorMessage = "Error: Insufficient balance (including minimum reserve of 1 XLM).";
        } else if (opCode === "op_no_destination") {
          errorMessage = "Error: Destination account does not exist on testnet.";
        } else if (txCode === "tx_bad_seq") {
          errorMessage = "Error: Sequence mismatch. Please try again.";
        } else if (txCode === "tx_bad_auth") {
          errorMessage = "Error: Auth failed. Reconnect your wallet and try again.";
        } else if (txCode === "tx_too_late") {
          errorMessage = "Error: Transaction expired. Please sign the transaction faster or try again.";
        } else {
          errorMessage = `Error: ${title || txCode || opCode || "Unknown network error"}`;
        }
      } else if (e.message) {
        errorMessage = `Error: ${e.message}`;
      }

      setStatus(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  const getStatusClassName = () => {
    if (!status) return "";
    const s = status.toLowerCase();
    if (s.includes("success") || s.includes("✅")) return "success";
    if (
      s.includes("failed") || s.includes("invalid") || s.includes("error") ||
      s.includes("insufficient") || s.includes("cancelled") ||
      s.includes("required") || s.includes("must be") || s.includes("not found")
    ) return "error";
    return "info";
  };

  return (
    <div className="payment-page-wrapper">
      <motion.div
        className="payment-container"
        variants={containerVariants}
        initial="hidden"
        animate="visible"
      >
        <motion.div variants={itemVariants} style={{ textAlign: 'center', marginBottom: '32px' }}>
          <h1 style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: "clamp(1.8rem, 4vw, 2.4rem)", fontWeight: 700, letterSpacing: "-0.02em", color: "#102A24", margin: 0 }}>
            Send Payment
          </h1>
          <p style={{ color: "#53665E", marginTop: '8px', marginBottom: 0 }}>
            Secure and fast Stellar testnet transactions
          </p>
        </motion.div>

        <motion.div
          className="card payment-card"
          variants={itemVariants}
          style={{ background: "#FFFFFF", border: "1px solid #DCE5E0", boxShadow: "0 4px 16px rgba(16,42,36,0.04)", borderRadius: 16 }}
        >

          {/* Balance Display */}
          <div
            className="balance-card"
            style={{ background: "#F5F7F6", border: "1px solid #DCE5E0", borderRadius: 12, padding: "16px 18px" }}
          >
            <span className="balance-label" style={{ color: "#53665E", fontSize: 14, fontWeight: 600 }}>Available Balance</span>
            <div className="balance-value-container" style={{ marginTop: 8 }}>
              <XLMIcon className="xlm-icon-large" style={{ color: "#087F5B" }} />
              <span className="balance-amount-large" style={{ color: "#102A24", fontWeight: 800 }}>{balance}</span>
              <span className="balance-currency" style={{ color: "#53665E" }}>XLM</span>
            </div>
          </div>

          {/* Payment Form */}
          <div className="payment-form">
            <div className="input-group">
              <label className="input-label" style={{ color: "#102A24", fontSize: 14, fontWeight: 600, marginBottom: 6, display: "block" }}>Receiver Address</label>
              <input
                className="form-input"
                placeholder="G..."
                value={receiver}
                onChange={(e) => setReceiver(e.target.value)}
                disabled={loading}
                style={{ background: "#FFFFFF", border: "1px solid #DCE5E0", color: "#102A24", borderRadius: 10, padding: "12px 14px" }}
              />
            </div>

            <div className="input-group">
              <label className="input-label" style={{ color: "#102A24", fontSize: 14, fontWeight: 600, marginBottom: 6, display: "block" }}>Amount (XLM)</label>
              <input
                className="form-input"
                placeholder="0.00"
                type="number"
                min="0.0000001"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                disabled={loading}
                style={{ background: "#FFFFFF", border: "1px solid #DCE5E0", color: "#102A24", borderRadius: 10, padding: "12px 14px" }}
              />
            </div>

            <button
              className="button button-primary button-large"
              onClick={sendPayment}
              disabled={loading}
              style={{ marginTop: "12px", background: "#087F5B", color: "#FFFFFF", border: "none", borderRadius: 12, padding: "14px 18px", fontWeight: 700 }}
            >
              {loading ? (
                <><span className="spinner"></span> Processing...</>
              ) : (
                "Send Payment"
              )}
            </button>
          </div>

          {/* Status Message */}
          {status && (
            <motion.div
              className={`status-message ${getStatusClassName()}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
            >
              {status}
            </motion.div>
          )}


          {txHash && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              style={{
                marginTop: "12px",
                padding: "12px 16px",
                background: "#ECFDF5",
                border: "1px solid #BFE7D2",
                borderRadius: "12px",
              }}
            >
              <p style={{ color: "#087F5B", fontSize: "0.82rem", marginBottom: "6px", fontWeight: 700 }}>
                Transaction Hash:
              </p>
              <p style={{ color: "#344740", fontSize: "0.78rem", wordBreak: "break-all", fontFamily: "monospace", margin: 0 }}>
                {txHash}
              </p>
              <a
                href={`https://stellar.expert/explorer/testnet/tx/${txHash}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: "inline-block", marginTop: "8px",
                  color: "#087F5B", fontSize: "0.82rem", fontWeight: 700,
                  textDecoration: "none",
                }}
              >
                View on Explorer ↗
              </a>
            </motion.div>
          )}
        </motion.div>
      </motion.div>
    </div>
  );
}
