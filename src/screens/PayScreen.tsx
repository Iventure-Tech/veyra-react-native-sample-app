import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useIsFocused, useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  wallet,
  usePaySession,
  type Token,
  type WalletTapEvent,
} from 'veyra-sdk-react-native';
import type { RootStackParamList } from '../../App';
import { forgetCardRequestId, getCardRequestId } from '../cardRequestIds';
import { DEVICE_NOT_BOUND_MESSAGE, DEVICE_NOT_BOUND_TITLE } from '../paymentResult';
import { theme } from '../theme';
import { Busy, Button, formatAmount, Section } from '../ui';

// How often the focused Pay screen re-reads the token list — token state can move without user
// action (LUK refresh, status sync), and this bounds how stale a long-parked screen can get.
// Sized against the LUK expiry (24 h): a couple of hours is plenty to catch a token freezing
// or unfreezing, without pointless churn (instructor decision, 2026-08-07).
const CARD_LIST_RELOAD_MS = 7_200_000; // 2 hours

/**
 * The wallet screen. `usePaySession` keeps tap-to-pay armed only while this screen is
 * focused; selecting a token (Android) arms it for tapping. Tokens with
 * `requiresOnline` are greyed out — the SDK restores them by itself.
 *
 * `setActiveToken` is what arms a token for this app run: it is how the SDK learns which token
 * a tap should use and where the tap callbacks are delivered. Storage remembering the token
 * from a previous run is not the same thing, so the screen re-arms the remembered token on
 * every focus rather than only when the user picks a different one.
 *
 * The screen also watches every token still awaiting activation, so one activated out of band
 * (call centre, issuer app) turns tappable here without the user reloading. Those observers
 * poll, so they follow the screen: paused when it blurs, resumed on focus, stopped when it
 * unmounts.
 */
export function PayScreen({
  navigation,
}: NativeStackScreenProps<RootStackParamList, 'Pay'>): React.JSX.Element {
  const focused = useIsFocused();
  usePaySession(focused);

  const [cards, setCards] = useState<Token[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [armedId, setArmedId] = useState<string | null>(null);
  const [tapStatus, setTapStatus] = useState<string | null>(null);

  const reload = useCallback(() => {
    wallet.getTokens().then(setCards).catch(() => setCards([]));
    wallet.getActiveToken().then((t) => setActiveId(t?.tokenUniqueReference ?? null)).catch(() => {});
  }, []);

  useFocusEffect(reload);

  // The SDK now pushes both of the changes this screen used to discover only by re-reading:
  // the issuer suspending or reactivating a token, and its payment keys running out or being
  // replenished. Subscribed once here (not per token) — the case that matters is a token changing
  // while this screen is already up, which is precisely when no re-read is coming.
  useEffect(() => {
    const subs = [
      wallet.observeTokenStatusChanged(reload),
      wallet.observeTokenKeyStateChanged(reload),
    ];
    return () => subs.forEach((s) => s.remove());
  }, [reload]);

  // The timer stays, and it is not redundant — it covers the one case the pushes deliberately
  // cannot. Payment keys also expire by *clock*, which happens with no SDK code running at all,
  // so nothing fires for it; only a re-read notices. The events make the other cases immediate
  // instead of up to CARD_LIST_RELOAD_MS late. Like the activation observers below, the poll
  // follows the screen: stopped on blur, restarted on focus.
  useEffect(() => {
    if (!focused) return;
    const id = setInterval(reload, CARD_LIST_RELOAD_MS);
    return () => clearInterval(id);
  }, [focused, reload]);

  // Re-arm the remembered token whenever this screen becomes the payment screen. Runs after
  // usePaySession above, so the pay session setActiveToken requires is already open.
  useEffect(() => {
    if (!focused || !activeId || activeId === armedId) return;
    wallet
      .setActiveToken(activeId)
      .then((selection) => {
        if (selection.responseStatus === 'APPROVED') setArmedId(activeId);
        else if (selection.responseStatusReason === 'CARD_DATA_MISSING') {
          Alert.alert('Token unavailable', selection.message ?? 'Remove this token and add it again.');
          reload();
        }
      })
      .catch(() => {});
  }, [focused, activeId, armedId, reload]);

  // A blurred screen is disarmed by the SDK — arm again on the next focus.
  useEffect(() => {
    if (!focused) setArmedId(null);
  }, [focused]);

  // A payment refused before anything was sent, for the token that would pay. Registered per token
  // — a handler hears only its own token — and released when the token changes or the screen goes.
  //
  // The two causes are kept apart deliberately, because the advice differs: connecting fixes
  // `requireOnline`, and can never fix `amountExceedCardLimit`, whose cap is provisioned with the
  // token. Telling the payer to go online for the second sends them round a loop that cannot work.
  useEffect(() => {
    const tur = cards?.find((c) => c.tokenUniqueReference === activeId)?.tokenUniqueReference;
    if (!tur) return;
    const sub = wallet.observePaymentRefusals(tur, (refusal) => {
      if (refusal.type === 'requireOnline') {
        Alert.alert(
          'Connect to the internet',
          `This token needs to refresh before it can pay ${formatAmount(refusal.amountMinorUnits)}.`
        );
      } else if (refusal.type === 'amountExceedCardLimit') {
        Alert.alert(
          'Amount too large for this token',
          refusal.cardLimitMinorUnits
            ? `This token can pay at most ${formatAmount(refusal.cardLimitMinorUnits)} in one payment — try a smaller amount, or another token.`
            : 'Try a smaller amount, or another token.'
        );
      } else {
        // deviceNotBound: neither going online nor a smaller amount helps.
        Alert.alert(DEVICE_NOT_BOUND_TITLE, DEVICE_NOT_BOUND_MESSAGE);
      }
      // A refusal can change what the token list should show (a spent key flips requiresOnline),
      // so re-read rather than leaving a stale row on the screen taps happen on.
      reload();
    });
    return () => sub.remove();
  }, [cards, activeId, reload]);

  // ── Activation observers ────────────────────────────────────────────────────
  // One per token still awaiting activation. Held in a ref (not state) because the
  // pause/resume/stop effects must act on the current set without re-running when it changes.
  const observed = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!cards) return;
    const pending = new Set(
      cards.filter((c) => c.requiresActivation).map((c) => c.tokenUniqueReference)
    );
    for (const ref of observed.current) {
      if (!pending.has(ref)) {
        observed.current.delete(ref);
        wallet.stopActivationObserver(ref).catch(() => {});
      }
    }
    for (const ref of pending) {
      if (observed.current.has(ref)) continue;
      observed.current.add(ref);
      // Each callback ends the observation, so the token leaves the observed set either way.
      wallet
        .observeActivation(
          ref,
          () => {
            observed.current.delete(ref);
            reload(); // the token is tappable now — refresh so it stops rendering as pending
          },
          () => observed.current.delete(ref),
          () => observed.current.delete(ref)
        )
        .catch(() => observed.current.delete(ref));
    }
  }, [cards, reload]);

  // Polling follows the screen. The SDK keeps the 5-minute timeout clock running while
  // paused, so a token activated during the pause is still picked up on the next resume.
  useEffect(() => {
    observed.current.forEach((ref) => {
      const call = focused ? wallet.resumeActivationObserver(ref) : wallet.pauseActivationObserver(ref);
      call.catch(() => {});
    });
  }, [focused]);

  useEffect(
    () => () => {
      observed.current.forEach((ref) => {
        wallet.stopActivationObserver(ref).catch(() => {});
      });
      observed.current.clear();
    },
    []
  );

  useEffect(() => {
    // Tap-to-pay is Android-only: on iOS observeTapEvents throws UNSUPPORTED_ON_PLATFORM, so subscribe
    // only where the token can be tapped.
    if (Platform.OS !== 'android') return;
    const sub = wallet.observeTapEvents((e: WalletTapEvent) => {
      if (e.type === 'transactionStarted') setTapStatus('Paying…');
      if (e.type === 'transactionCompleted') {
        setTapStatus(null);
        Alert.alert(e.status, `${e.message ?? ''} ${e.amountMinorUnits ? formatAmount(e.amountMinorUnits) : ''}`.trim());
        // A tap can change token state (a token that spent its last payment key flips to
        // `requiresOnline`, and the recent-transactions preview grows) — re-read the list so
        // that renders here, on the screen taps happen on, not on the next navigation.
        reload();
      }
    });
    return () => sub.remove();
  }, [reload]);

  const removeCard = (card: Token) => {
    Alert.alert('Remove this token?', 'The token is deactivated on the backend and removed from this device.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            // Remove names the add-token attempt that created the token; on APPROVED the SDK removes
            // the token from this phone. A token with no recorded id is removed by its token reference.
            const clientRequestId = await getCardRequestId(card.tokenUniqueReference).catch(() => null);
            const removal = clientRequestId
              ? await wallet.deactivateDigitise(clientRequestId)
              : await wallet.deactivateToken(card.tokenUniqueReference);
            // Only APPROVED removed the token; anything else leaves it in the wallet, so say why.
            if (removal.responseStatus !== 'APPROVED') {
              Alert.alert(
                'Token not removed',
                removal.responseStatusReason === 'NO_NETWORK_CONNECTION'
                  ? 'No internet connection — connect and try again.'
                  : `${removal.message ?? 'The card was not removed'} (${removal.responseStatusReason ?? removal.responseStatus})`
              );
              return;
            }
            await forgetCardRequestId(card.tokenUniqueReference).catch(() => {});
            reload();
          } catch (e) {
            // Only a setup mistake rejects.
            Alert.alert('Could not remove token', (e as Error).message);
          }
        },
      },
    ]);
  };

  const selectCard = async (card: Token) => {
    try {
      // Android: arms tap-to-pay for this token (needs the pay session — mounted above).
      const selection = await wallet.setActiveToken(card.tokenUniqueReference);
      // An answer: FAILED / CARD_NOT_FOUND (gone from this wallet) or CARD_DATA_MISSING (add it again).
      if (selection.responseStatus !== 'APPROVED') {
        Alert.alert('Cannot select token', `${selection.message ?? 'This card cannot be selected'} (${selection.responseStatusReason ?? selection.responseStatus})`);
        reload();
        return;
      }
      setActiveId(card.tokenUniqueReference);
      setArmedId(card.tokenUniqueReference);
    } catch (e) {
      // Only a setup error rejects.
      Alert.alert('Cannot select token', (e as Error).message);
    }
  };

  if (cards === null) return <Busy label="Loading tokens…" />;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {cards.length === 0 && (
        <Section title="No tokens yet">
          <Text style={styles.body}>Add your bank account as a contactless token.</Text>
        </Section>
      )}
      {cards.map((card) => {
        const active = card.tokenUniqueReference === activeId;
        const blocked = card.requiresOnline || card.cardDataMissing || !card.isActive || card.requiresActivation;
        return (
          <View key={card.tokenUniqueReference} style={[styles.card, blocked && styles.cardBlocked, active && styles.cardActive]}>
            <Text style={styles.cardPan}>{card.maskedPan}</Text>
            <Text style={styles.cardMeta}>
              {card.cardHolderName ?? ''} {card.expiry ? `· ${card.expiry}` : ''}
            </Text>
            {card.requiresActivation && <Text style={styles.cardNote}>Needs activation</Text>}
            {card.requiresOnline && <Text style={styles.cardNote}>Go online to pay</Text>}
            {card.cardDataMissing && <Text style={styles.cardNote}>Remove this token and add it again</Text>}
            {!card.isActive && !card.requiresActivation && !card.cardDataMissing && <Text style={styles.cardNote}>{card.status ?? 'Inactive'}</Text>}
            {!blocked && !active && <Button title="Use for tap" onPress={() => selectCard(card)} />}
            {active && <Text style={styles.cardNote}>Ready to tap ✓</Text>}
            <Button
              title="Transactions"
              onPress={() =>
                navigation.navigate('WalletTransactions', {
                  tokenUniqueReference: card.tokenUniqueReference,
                })
              }
            />
            {!blocked && (
              <Button title="Show QR to pay" onPress={() => navigation.navigate('ShowToPay', { tokenUniqueReference: card.tokenUniqueReference })} />
            )}
            <Button title="Remove token" destructive onPress={() => removeCard(card)} />
          </View>
        );
      })}

      {tapStatus && <Busy label={tapStatus} />}

      <Section title="Actions">
        <Button title="Add token" onPress={() => navigation.navigate('AddCard')} />
        <Button title="Scan to pay" onPress={() => navigation.navigate('ScanToPay')} />
        <Button title="Receipts" onPress={() => navigation.navigate('WalletReceipts')} />
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16 },
  card: {
    backgroundColor: theme.bankCardRed,
    borderRadius: 12,
    padding: 16,
    marginVertical: 8,
  },
  cardActive: { borderWidth: 2, borderColor: theme.successGreen },
  cardBlocked: { opacity: 0.5 },
  cardPan: { color: theme.textPrimary, fontSize: 18, letterSpacing: 2 },
  cardMeta: { color: theme.textSecondary, marginTop: 4, marginBottom: 8 },
  cardNote: { color: theme.warningOrange, marginBottom: 6 },
  body: { color: theme.textSecondary },
});
