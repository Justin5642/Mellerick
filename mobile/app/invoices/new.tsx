import { useEffect, useState } from "react";
import { View, Text, ScrollView, StyleSheet, TextInput, TouchableOpacity, Alert, Platform } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import DateTimePicker, { type DateTimePickerEvent } from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "../../lib/theme";
import { useFinance } from "../../lib/data/hooks/useFinance";
import { useWriteOutcome } from "../../lib/data/hooks/useWriteOutcome";
import { CustomerPicker } from "../../components/finance/customer-picker";
import { localDateKey } from "../../lib/date";
import { LineItemsEditor, newItem, type EditableItem } from "../../components/finance/line-items-editor";
import { MoneyText } from "../../design/components/MoneyText";
import { describeReadFailure } from "../../design/components/ScreenError";
import { getInvoiceJobPrefill } from "../../lib/data/reads/finance";
import { getCustomer } from "../../lib/data/reads/customers";
import type { CustomerListRow } from "../../lib/data/reads/customers";
import { findInvoiceForPo, getInvoiceJobPos, type InvoicePo } from "../../lib/data/reads/invoiceExtras";
import { computeTotals } from "../../lib/data/repositories/finance";
import { claimBuilderPo, poForCustomerPo, poInvoiceLines, pricedPos } from "../../lib/poInvoice";
import { normalizeCustomerPo } from "../../lib/customerPo";
import { claimColumns, emptyClaimDraft, type ClaimDraft } from "../../lib/progressClaim";
import { CustomerPoField } from "../../components/finance/customer-po-field";
import { ProgressClaimFields } from "../../components/finance/progress-claim-fields";
import { userMessage, QUEUED_MESSAGE } from "../../lib/userMessage";
import { toast } from "../../components/Toast";

interface UnbilledVariation { id: string; name: string; description: string; unitPrice: number }

export default function NewInvoiceScreen() {
  const router = useRouter();
  const finance = useFinance();
  const writeOutcome = useWriteOutcome();
  // poId: "invoice this PO" — its number, a title naming it, and its value as the lines (lib/poInvoice.ts).
  const { jobId, customerId, poId } = useLocalSearchParams<{ jobId?: string; customerId?: string; poId?: string }>();
  const [customer, setCustomer] = useState<CustomerListRow | null>(null);
  const [pickCustomer, setPickCustomer] = useState(false);
  const [title, setTitle] = useState("");
  const [workDescription, setWorkDescription] = useState("");
  const [dueDate, setDueDate] = useState<Date | null>(null);
  const [showDate, setShowDate] = useState(false);
  const [items, setItems] = useState<EditableItem[]>([newItem()]);
  const [notes, setNotes] = useState("");
  const [unbilled, setUnbilled] = useState<UnbilledVariation[]>([]);
  const [saving, setSaving] = useState(false);
  const [prefilling, setPrefilling] = useState(!!jobId);
  const [prefillError, setPrefillError] = useState<unknown>(null);
  const [prefillAttempt, setPrefillAttempt] = useState(0);
  // The builder's PO number (0083) and the job's priced POs (several = a picker).
  const [customerPo, setCustomerPo] = useState("");
  const [jobPos, setJobPos] = useState<InvoicePo[]>([]);
  const [poAlreadyInvoiced, setPoAlreadyInvoiced] = useState<string | null>(null);
  const [claim, setClaim] = useState<ClaimDraft>(emptyClaimDraft);

  // Create-from-job: prefill customer, title, work description, line items, and
  // load the job's unbilled approved variations to optionally add.
  //
  // getInvoiceJobPrefill throws on a failed query. Uncaught, the rejection never
  // cleared `prefilling`, so the screen sat on "Loading job details…" forever.
  // Clearing the flag alone would be worse: the form would then claim it was
  // prefilled from the job while holding none of the job's line items or
  // approved variations, and an invoice sent from that form under-bills the
  // customer with nothing on screen to suggest anything went wrong.
  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    void (async () => {
      try {
        // The POs are a convenience: their failure never blocks the job prefill.
        const [p, jp] = await Promise.all([getInvoiceJobPrefill(jobId), getInvoiceJobPos(jobId).catch(() => null)]);
        if (cancelled || !p) { setPrefilling(false); return; }
        setCustomer({ id: p.customerId, name: p.customerName ?? "Customer" } as CustomerListRow);
        setWorkDescription(p.workDescription ?? "");
        setUnbilled(p.unbilledVariations);
        const pos = jp?.pos ?? [];
        setJobPos(pricedPos(pos));
        const po = poId ? pos.find((x) => x.id === poId) ?? null : null;
        if (po) {
          // Invoicing one PO: its own lines, not the whole job's.
          setTitle(p.title ? `${p.title} — PO ${po.po_number}` : `PO ${po.po_number}`);
          setItems(poInvoiceLines(po).map((l) => newItem(l)));
          setCustomerPo(po.po_number);
          findInvoiceForPo(jobId, po.po_number).then((n) => !cancelled && setPoAlreadyInvoiced(n)).catch(() => {});
        } else {
          setTitle(p.title);
          if (p.items.length > 0) {
            setItems(p.items.map((i) => newItem({ name: i.name, description: i.description ?? "", quantity: String(i.quantity), unit_price: String(i.unitPrice) })));
          }
          setCustomerPo(jp?.customerPo ?? "");
          if (poId) Alert.alert("PO not found", "Couldn't load that PO. Pick it from the PO list below.");
        }
        setPrefilling(false);
      } catch (e) {
        if (cancelled) return;
        setPrefillError(e);
        setPrefilling(false);
      }
    })();
    return () => { cancelled = true; };
  }, [jobId, poId, prefillAttempt]);

  function retryPrefill() {
    setPrefillError(null);
    setPrefilling(true);
    setPrefillAttempt((n) => n + 1);
  }

  // Pre-select the customer when launched from a customer's "New Invoice"
  // shortcut (only when not already prefilling from a job).
  useEffect(() => {
    if (!customerId || jobId) return;
    let cancelled = false;
    getCustomer(customerId).then((c) => !cancelled && c && setCustomer({ id: c.id, name: c.name } as CustomerListRow)).catch(() => {});
    return () => { cancelled = true; };
  }, [customerId, jobId]);

  function onDateChange(event: DateTimePickerEvent, selected?: Date) {
    setShowDate(Platform.OS === "ios");
    if (event.type === "set" && selected) setDueDate(selected);
  }

  function addVariation(v: UnbilledVariation) {
    setItems((prev) => {
      const blankOnly = prev.length === 1 && !prev[0].name.trim() && (parseFloat(prev[0].unit_price) || 0) === 0;
      const base = blankOnly ? [] : prev;
      return [...base, newItem({ name: v.name, description: v.description, quantity: "1", unit_price: String(v.unitPrice), variationId: v.id })];
    });
  }

  const addedVariationIds = new Set(items.map((i) => i.variationId).filter(Boolean));
  const availableVariations = unbilled.filter((v) => !addedVariationIds.has(v.id));
  const prefillFailure = prefillError ? describeReadFailure(prefillError) : null;
  const pickedPo = poForCustomerPo(jobPos, customerPo);
  const subtotal = computeTotals(
    items.filter((i) => i.name.trim()).map((i) => ({ name: i.name, quantity: parseFloat(i.quantity) || 0, unitPrice: parseFloat(i.unit_price) || 0 }))
  ).subtotal;

  function fillFromPo(po: InvoicePo) {
    setItems(poInvoiceLines(po).map((l) => newItem(l)));
    setTitle((t) => (t.includes(`PO ${po.po_number}`) ? t : t ? `${t} — PO ${po.po_number}` : `PO ${po.po_number}`));
  }

  async function save() {
    if (saving || !finance.ready) return;
    const named = items.filter((i) => i.name.trim());
    const lineItems = named.map((i) => ({ name: i.name.trim(), description: i.description.trim() || null, quantity: parseFloat(i.quantity) || 0, unitPrice: parseFloat(i.unit_price) || 0 }));
    if (!customer) { Alert.alert("Customer required", "Select a customer for this invoice."); return; }
    if (!title.trim()) { Alert.alert("Title required", "Enter an invoice title."); return; }
    if (lineItems.length === 0) { Alert.alert("Line items required", "Add at least one named line item."); return; }
    const claimCols = claimColumns(claim);
    if (!claimCols.ok) { Alert.alert("Progress claim", claimCols.error); return; }
    setSaving(true);
    try {
      // Variations still present as named line items get marked billed; the job
      // clears its ready_to_invoice. Only when creating from a job.
      const markVariationIds = named.map((i) => i.variationId).filter((v): v is string => !!v);
      const { result, synced } = await finance.createInvoice({
        customerId: customer.id,
        jobId: jobId ?? null,
        title: title.trim(),
        dueDateIso: dueDate ? localDateKey(dueDate) : null,
        notes: notes.trim() || null,
        workDescription: workDescription.trim() || null,
        items: lineItems,
        customerPo: normalizeCustomerPo(customerPo),
        claim: claimCols.columns,
        reconcile: jobId ? { markVariationIds } : null,
      });
      if (!synced) {
        toast.success(QUEUED_MESSAGE);
        router.back();
      } else if ((await writeOutcome(result)) === "failed") {
        // Online but the server rejected the write — don't navigate to a detail
        // for an invoice that never persisted; it's queued and will retry.
        Alert.alert("Couldn't save the invoice", "The server rejected it — it's queued and will retry. Check the sync status for details.");
        router.back();
      } else {
        router.replace(`/invoices/${result}`);
      }
    } catch (e) {
      toast.error(`Couldn't create invoice: ${userMessage(e, "Please try again.")}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: jobId ? "Invoice from Job" : "New Invoice" }} />

      {prefilling && <Text style={styles.prefill}>Loading job details…</Text>}
      {jobId && !prefilling && !prefillFailure && <Text style={styles.prefill}>Prefilled from the job — review before creating.</Text>}

      {/* Stays on the form rather than replacing it: the invoice can still be
          written by hand, but only if the reader knows nothing was filled in. */}
      {prefillFailure && (
        <View style={styles.prefillFail}>
          <Ionicons name="warning-outline" size={15} color={colors.orange700} />
          <View style={styles.prefillFailBody}>
            <Text style={styles.prefillFailText}>
              {prefillFailure.isOffline
                ? "You're offline, so this job's details couldn't be loaded."
                : "This job's details couldn't be loaded."}{" "}
              Nothing was prefilled — the job&apos;s line items and any approved variations are not on this invoice yet.
            </Text>
            <Text style={styles.prefillFailDetail} selectable>{prefillFailure.detail}</Text>
            <TouchableOpacity onPress={retryPrefill} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.prefillFailRetry}>Try again</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      <Text style={styles.label}>Customer</Text>
      <TouchableOpacity style={styles.selector} onPress={() => setPickCustomer(true)}>
        <Text style={[styles.selectorText, !customer && styles.placeholder]}>{customer ? customer.name : "Select customer…"}</Text>
        <Ionicons name="chevron-forward" size={16} color={colors.slate400} />
      </TouchableOpacity>

      <Text style={styles.label}>Title</Text>
      <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholder="e.g. Backflow retest — annual" placeholderTextColor={colors.slate400} />

      <Text style={styles.label}>Due date (optional)</Text>
      <TouchableOpacity style={styles.selector} onPress={() => setShowDate(true)}>
        <Text style={[styles.selectorText, !dueDate && styles.placeholder]}>{dueDate ? dueDate.toLocaleDateString("en-AU") : "No due date"}</Text>
        <Ionicons name="calendar-outline" size={16} color={colors.slate400} />
      </TouchableOpacity>
      {/* Payment terms: fill the due date 14 or 30 days from today. */}
      <View style={[styles.varChips, { marginTop: 8 }]}>
        {[14, 30].map((n) => (
          <TouchableOpacity
            key={n}
            style={styles.varChip}
            onPress={() => {
              const d = new Date();
              d.setDate(d.getDate() + n);
              setDueDate(d);
            }}
          >
            <Text style={styles.varChipText}>{n} days</Text>
          </TouchableOpacity>
        ))}
      </View>
      {showDate && <DateTimePicker value={dueDate ?? new Date()} mode="date" onChange={onDateChange} />}

      <CustomerPoField value={customerPo} onChange={(v) => { setCustomerPo(v); setPoAlreadyInvoiced(null); }} pos={jobPos} alreadyInvoiced={poAlreadyInvoiced} />
      {jobPos.length > 1 && pickedPo && (
        <TouchableOpacity onPress={() => fillFromPo(pickedPo)} accessibilityRole="button" hitSlop={6}>
          <Text style={styles.poFill}>Use PO {pickedPo.po_number}&apos;s value as the line items</Text>
        </TouchableOpacity>
      )}

      <Text style={[styles.label, { marginTop: 18 }]}>Line items</Text>
      <LineItemsEditor items={items} onChange={setItems} />

      {availableVariations.length > 0 && (
        <View style={styles.varBlock}>
          <Text style={styles.varHead}>Unbilled variations — tap to add</Text>
          <View style={styles.varChips}>
            {availableVariations.map((v) => (
              <TouchableOpacity key={v.id} style={styles.varChip} onPress={() => addVariation(v)}>
                <Ionicons name="add" size={14} color={colors.blue600} />
                <Text style={styles.varChipText} numberOfLines={1}>{v.name} · </Text>
                <MoneyText amount={v.unitPrice} style={styles.varChipText} />
              </TouchableOpacity>
            ))}
          </View>
        </View>
      )}

      {(jobId || workDescription) && (
        <>
          <Text style={[styles.label, { marginTop: 18 }]}>Work carried out (optional)</Text>
          <TextInput style={[styles.input, styles.multiline]} value={workDescription} onChangeText={setWorkDescription} placeholder="Customer-facing description of works" placeholderTextColor={colors.slate400} multiline />
        </>
      )}

      <ProgressClaimFields
        value={claim}
        onChange={setClaim}
        jobId={jobId ?? null}
        subtotal={subtotal}
        jobPoTotal={jobPos.reduce((s, p) => s + Number(p.total_value || 0), 0) || null}
        builderPo={claimBuilderPo(jobPos, pickedPo)}
      />

      <Text style={[styles.label, { marginTop: 18 }]}>Notes (optional)</Text>
      <TextInput style={[styles.input, styles.multiline]} value={notes} onChangeText={setNotes} placeholder="Notes shown on the invoice" placeholderTextColor={colors.slate400} multiline />

      <TouchableOpacity style={[styles.saveBtn, saving && styles.saveBtnDisabled]} onPress={save} disabled={saving}>
        <Text style={styles.saveText}>{saving ? "Saving…" : "Create draft invoice"}</Text>
      </TouchableOpacity>
      <Text style={styles.footnote}>Created as a draft. Send it, open its PDF or push it to Xero from the invoice.</Text>

      <CustomerPicker visible={pickCustomer} onClose={() => setPickCustomer(false)} onSelect={(c) => { setCustomer(c); setPickCustomer(false); }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 40 },
  prefill: { fontSize: 12, color: colors.blue600, fontWeight: "600", marginBottom: 6 },
  prefillFail: { flexDirection: "row", gap: 8, alignItems: "flex-start", backgroundColor: colors.orange100, borderRadius: 10, padding: 10, marginBottom: 6 },
  prefillFailBody: { flex: 1 },
  prefillFailText: { fontSize: 12, color: colors.orange700, lineHeight: 16 },
  prefillFailDetail: { fontSize: 11, color: colors.orange700, fontFamily: "monospace", marginTop: 6 },
  prefillFailRetry: { fontSize: 13, fontWeight: "700", color: colors.blue600, marginTop: 8 },
  label: { fontSize: 12, fontWeight: "700", color: colors.slate500, textTransform: "uppercase", marginBottom: 6, marginTop: 10 },
  selector: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, backgroundColor: colors.card },
  selectorText: { fontSize: 14, color: colors.slate900, fontWeight: "500" },
  placeholder: { color: colors.slate400, fontWeight: "400" },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, backgroundColor: colors.card, color: colors.slate900 },
  multiline: { minHeight: 64, textAlignVertical: "top" },
  varBlock: { marginTop: 14 },
  varHead: { fontSize: 12, fontWeight: "700", color: colors.slate500, textTransform: "uppercase", marginBottom: 8 },
  varChips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  varChip: { flexDirection: "row", alignItems: "center", gap: 4, maxWidth: "100%", paddingHorizontal: 10, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.blue100, backgroundColor: colors.blue100 },
  varChipText: { fontSize: 12, fontWeight: "600", color: colors.blue600, flexShrink: 1 },
  saveBtn: { backgroundColor: colors.blue600, borderRadius: 10, paddingVertical: 14, alignItems: "center", marginTop: 22 },
  saveBtnDisabled: { opacity: 0.6 },
  saveText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  footnote: { fontSize: 11, color: colors.slate400, textAlign: "center", marginTop: 10 },
  poFill: { fontSize: 13, fontWeight: "700", color: colors.blue600, marginTop: 8 },
});
