import React, { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  wallet,
  VeyraError,
  type ActivationMethodInfo,
  type CancelResult,
  type Bank,
} from 'veyra-sdk-react-native';
import type { RootStackParamList } from '../../App';
import { SAMPLE_ACCOUNT } from '../../veyra.config';
import { CANNOT_CANCEL_MESSAGE, cancelAction, cancelRefusedTooLate, isCancelledOutcome, newClientRequestId } from '../cancel';
import { recordCardRequestId } from '../cardRequestIds';
import { shouldDeactivateLostDigitise } from '../lostDigitise';
import { useSession } from '../session';
import { theme } from '../theme';
import { Busy, Button, Field, FormScrollView, Section } from '../ui';

type Step = 'form' | 'banks' | 'digitising' | 'chooseMethod' | 'enterCode' | 'waiting';

/**
 * Add token: eligibility pre-check → digitise → request activation code → activate
 * (or observe). The bank picker fills the institution code from the issuer list.
 */
export function AddCardScreen({
  navigation,
}: NativeStackScreenProps<RootStackParamList, 'AddCard'>): React.JSX.Element {
  const [step, setStep] = useState<Step>('form');
  const [banks, setBanks] = useState<Bank[]>([]);
  const [bankName, setBankName] = useState<string | null>(null);
  // The wallet account id is the email the user enters below — never a literal or a separate field.
  // The SDK hashes that value and the issuer compares it against the email/phone it holds for the
  // account, so a placeholder can never match and costs the digitisation its identity-match signal.
  // Customer id, account holder name and BVN are as the user enters them (pre-filled, editable).
  // The customer id is the customer this token is added for: signed in to the SDK on submit, and
  // sent as the consumer identifier.
  const { session, signInAs } = useSession();
  const [form, setForm] = useState({ ...SAMPLE_ACCOUNT, customerId: session.customerId });
  const [tokenRef, setTokenRef] = useState<string | null>(null);
  const [methods, setMethods] = useState<ActivationMethodInfo[]>([]);
  const [code, setCode] = useState('');
  const observedRef = useRef<string | null>(null);
  // The clientRequestId of the digitise running right now (null when none is). It is what Cancel
  // names: wallet.cancelDigitise(clientRequestId).
  const [digitiseRequestId, setDigitiseRequestId] = useState<string | null>(null);
  const [cancelRefused, setCancelRefused] = useState(false);

  useEffect(() => {
    wallet
      .getBanks()
      .then((list) => {
        setBanks(list.banks);
        // A read that could not be made answers with a reason, not a rejection. An offline device
        // is the one worth interrupting for: the bank picker will stay empty until the user
        // reconnects. Everything else stays silent — the user can still type the institution code.
        if (list.responseStatusReason === 'NO_NETWORK_CONNECTION') {
          Alert.alert('No internet connection', 'Reconnect and reopen this screen to load banks.');
        }
      })
      .catch(() => {});
  }, []);

  // The activation observer must not outlive this screen.
  useEffect(
    () => () => {
      if (observedRef.current) {
        wallet.stopActivationObserver(observedRef.current).catch(() => {});
      }
    },
    []
  );

  const pickBank = (bank: Bank) => {
    setForm({ ...form, institutionCode: bank.institutionCode });
    setBankName(bank.name);
    setStep('form');
  };

  const digitise = async () => {
    const customerId = form.customerId.trim();
    // Also the wallet account id: the SDK hashes it and the issuer compares that hash with the
    // email/phone registered on the account.
    const email = form.emailAddress.trim();
    const accountHolderName = form.accountHolderName.trim();
    const bvn = form.bvn.trim();
    const missing = !customerId
      ? 'the customer ID'
      : !accountHolderName
        ? 'the account holder name'
        : !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
          ? 'a valid email'
          : null;
    if (missing) {
      Alert.alert('Missing details', `Enter ${missing}.`);
      return;
    }
    setStep('digitising');
    try {
      // The token belongs to the customer entered here: sign them in first (switching the SDK if
      // someone else was signed in), so it is added to that customer's wallet.
      await signInAs(customerId);
      // Eligibility pre-check: a declined account never reaches digitise.
      const eligibility = await wallet.verifyAccount({
        accountNumber: form.accountNumber,
        institutionCode: form.institutionCode,
        walletAccountId: email,
        accountHolderName,
        accountNumberSource: 'MANUAL',
      });
      if (!eligibility.isApproved) {
        // DECLINED: the account is not eligible. FAILED: the check could not be run. NOT_SENT: it
        // never reached Veyra — fix the reason (e.g. the connection) and check again as is.
        Alert.alert(
          eligibility.responseStatus === 'DECLINED' ? 'Account not eligible' : 'Could not check the account',
          `${eligibility.message ?? 'Not approved'} (${eligibility.responseStatusReason ?? eligibility.responseStatus ?? '-'})`
        );
        setStep('form');
        return;
      }

      // A fresh reference for this attempt, so it can be cancelled while it is still on the device.
      // Without one the SDK generates its own and the attempt cannot be cancelled.
      const clientRequestId = newClientRequestId();
      setCancelRefused(false);
      setDigitiseRequestId(clientRequestId);
      let result: Awaited<ReturnType<typeof wallet.digitise>>;
      try {
        result = await wallet.digitise({
          accountNumber: form.accountNumber,
          institutionCode: form.institutionCode,
          accountHolderName,
          walletAccountId: email,
          emailAddress: email,
          recommendation: 'APPROVE', // your app's own risk decision — never hardcode in production
          consumerIdentifier: customerId,
          // Optional: an issuer's own app may leave it out (the backend refuses a non-issuer app
          // with BVN_REQUIRED). An empty field is sent as no BVN at all, never as "".
          bvn: bvn || undefined,
          accountHolderAddress: form.accountHolderAddress,
          mobileNumber: form.mobileNumber,
          accountNumberSource: 'MANUAL',
          bankName: bankName ?? banks.find((b) => b.institutionCode === form.institutionCode)?.name,
          clientRequestId,
        });
      } finally {
        setDigitiseRequestId(null);
        setCancelRefused(false);
      }
      // Cancelled before it was sent: nothing was added — close the screen, nothing to explain.
      if (isCancelledOutcome(result)) {
        navigation.goBack();
        return;
      }
      if (!result.isApproved && !result.requiresActivation) {
        // Digitise is never PENDING: DECLINED, FAILED, or NOT_SENT (never reached Veyra — retry as is).
        let detail = `${result.message ?? 'Not approved'} (${result.responseStatusReason ?? result.responseStatus ?? '-'})`;
        // Sent, but no usable answer: the server may have created a token this phone never
        // received. Switch it off by this attempt's id; the next "Add" is a new attempt.
        if (shouldDeactivateLostDigitise(result) && result.clientRequestId) {
          const cleanup = await wallet.deactivateDigitise(result.clientRequestId);
          const answer = [cleanup.responseStatus, cleanup.responseStatusReason].filter(Boolean).join(' / ');
          detail += `\nAny token this attempt created was switched off: ${answer}`;
        }
        Alert.alert(result.responseStatus === 'NOT_SENT' ? 'Token not added' : 'Declined', detail);
        setStep('form');
        return;
      }
      // "Remove token" later names this add-token attempt by its id. Losing it only means the token is
      // removed by its token reference instead, so a storage failure doesn't fail the add.
      await recordCardRequestId(result).catch(() => {});
      setTokenRef(result.tokenUniqueReference);
      if (result.requiresActivation) {
        setMethods(result.activationMethods);
        setStep('chooseMethod');
      } else {
        Alert.alert('Token added', 'Your token is ready to pay.');
        navigation.goBack();
      }
    } catch (e) {
      // Only a setup mistake rejects.
      Alert.alert('Add token failed', (e as VeyraError).message);
      setStep('form');
    }
  };

  /**
   * Cancel names the digitise by its clientRequestId. It can be cancelled only while still on the
   * device (attestation, before the request is sent); once sent it runs to its normal result.
   */
  const cancelDigitise = async () => {
    // Before the digitise has started (the eligibility check) there is nothing to cancel: just close.
    if (!digitiseRequestId) {
      navigation.goBack();
      return;
    }
    let answer: CancelResult;
    try {
      answer = await wallet.cancelDigitise(digitiseRequestId);
    } catch (e) {
      // Only a setup mistake rejects.
      Alert.alert('Cannot cancel', (e as VeyraError).message);
      return;
    }
    if (cancelRefusedTooLate(answer)) {
      // Already with the bank: say so and keep waiting for the result the digitise still delivers.
      setCancelRefused(true);
    }
    if (cancelAction(answer) === 'LEAVE') {
      // No digitise under that id is running any more: just close.
      setDigitiseRequestId(null);
      navigation.goBack();
    }
    // CANCELLED: the digitise's own NOT_SENT / CANCELLED outcome takes the screen back.
  };

  const requestCode = async (method: ActivationMethodInfo) => {
    if (!tokenRef) return;
    try {
      const sent = await wallet.requestActivationCode(tokenRef, method.medium);
      if (sent.responseStatus !== 'APPROVED') {
        Alert.alert(
          'Could not send code',
          `${sent.message ?? 'The code was not sent'} (${sent.failureCode ?? sent.responseStatusReason ?? sent.responseStatus ?? '-'})`
        );
        return;
      }
      // Activated out of band (call centre, issuer app) while the code is being typed: close.
      await wallet.observeActivation(
        tokenRef,
        () => {
          Alert.alert('Token activated', 'Your token is ready to pay.');
          navigation.goBack();
        },
        () => setStep('enterCode')
      );
      observedRef.current = tokenRef;
      setStep('enterCode');
    } catch (e) {
      Alert.alert('Could not send code', (e as Error).message);
    }
  };

  const activate = async () => {
    if (!tokenRef) return;
    setStep('waiting');
    try {
      const response = await wallet.activate(tokenRef, code);
      if (response.status === 'SUCCESS') {
        Alert.alert('Token activated', 'Your token is ready to pay.');
        navigation.goBack();
      } else {
        // failureCode says what to do (CODE_INVALID: try again; CODE_EXPIRED: resend…); a NOT_SENT
        // answer never reached Veyra, so the same code can be submitted again.
        Alert.alert(
          'Activation failed',
          `${response.message ?? ''} (${response.failureCode ?? response.responseStatusReason ?? response.responseStatus ?? '-'})`
        );
        setStep('enterCode');
      }
    } catch (e) {
      Alert.alert('Activation failed', (e as Error).message);
      setStep('enterCode');
    }
  };

  return (
    <FormScrollView contentContainerStyle={styles.container}>
      {step === 'banks' && (
        <Section title="Choose your bank">
          {banks.length === 0 && <Busy label="Loading banks…" />}
          {banks.map((b) => (
            <Pressable key={b.institutionCode} style={styles.bankRow} onPress={() => pickBank(b)}>
              <Text style={styles.bankName}>{b.name}</Text>
              <Text style={styles.bankCode}>{b.institutionCode}</Text>
            </Pressable>
          ))}
          <Button title="Cancel" destructive onPress={() => setStep('form')} />
        </Section>
      )}

      {step === 'form' && (
        <Section title="Account details">
          <Field label="Account number" value={form.accountNumber} onChangeText={(v) => setForm({ ...form, accountNumber: v })} keyboardType="numeric" />
          <Button
            title={bankName ? `Bank: ${bankName} (${form.institutionCode})` : `Choose bank (${form.institutionCode || 'not set'})`}
            onPress={() => setStep('banks')}
          />
          <Field label="Customer ID" value={form.customerId} onChangeText={(v) => setForm({ ...form, customerId: v })} />
          <Field label="Account holder name" value={form.accountHolderName} onChangeText={(v) => setForm({ ...form, accountHolderName: v })} />
          <Field label="BVN (optional)" value={form.bvn} onChangeText={(v) => setForm({ ...form, bvn: v })} keyboardType="numeric" />
          <Field label="Email" value={form.emailAddress} onChangeText={(v) => setForm({ ...form, emailAddress: v })} keyboardType="email-address" />
          <Field label="Mobile number" value={form.mobileNumber} onChangeText={(v) => setForm({ ...form, mobileNumber: v })} keyboardType="phone-pad" />
          <Field label="Address" value={form.accountHolderAddress} onChangeText={(v) => setForm({ ...form, accountHolderAddress: v })} />
          <Button title="Add token" onPress={digitise} />
        </Section>
      )}

      {step === 'digitising' && (
        <Section title="Adding your token">
          <Busy label="Checking eligibility and adding your token…" />
          {!cancelRefused && <Button title="Cancel" destructive onPress={cancelDigitise} />}
          {cancelRefused && <Text style={styles.body}>{CANNOT_CANCEL_MESSAGE} — waiting for the result.</Text>}
        </Section>
      )}

      {step === 'chooseMethod' && (
        <Section title="Verify it's you">
          <Text style={styles.body}>Where should we send your activation code?</Text>
          {methods.map((m) => (
            <Button key={m.medium} title={`${m.medium} ${m.contact ?? ''}`} onPress={() => requestCode(m)} />
          ))}
        </Section>
      )}

      {step === 'enterCode' && (
        <Section title="Enter the activation code">
          <Field label="Code" value={code} onChangeText={setCode} keyboardType="numeric" />
          <Button title="Activate" onPress={activate} />
        </Section>
      )}

      {step === 'waiting' && <Busy label="Activating…" />}
    </FormScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16 },
  body: { color: theme.textPrimary },
  bankRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: theme.bankHairline,
  },
  bankName: { color: theme.textPrimary, flexShrink: 1 },
  bankCode: { color: theme.textSecondary },
});
