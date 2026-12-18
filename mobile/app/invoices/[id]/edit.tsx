import { useCallback, useEffect, useState } from "react";
import { View, Text, ScrollView, StyleSheet, TextInput, TouchableOpacity, Alert, Platform, ActivityIndicator } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import DateTimePicker, { type DateTimePickerEvent } from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";
import { colors } from "../../../lib/theme";
import { formatInvoiceNumber } from "../../../lib/finance";
import { useFinance } from "../../../lib/data/hooks/useFinance";
import { useWriteOutcome } from "../../../lib/data/hooks/useWriteOutcome";
import { LineItemsEditor, type EditableItem } from "../../../components/finance/line-items-editor";
import { getInvoice, type InvoiceDetail } from "../../../lib/data/reads/finance";
import { ScreenError } from "../../../design/components/ScreenError";
import { localDateKey } from "../../../lib/date";
import { getInvoiceJobPos, type InvoicePo } from "../../../lib/data/reads/invoiceExtras";
import { computeTotals } from "../../../lib/data/repositories/finance";
import { claimBuilderPo, poForCustomerPo, pricedPos } from "../../../lib/poInvoice";
import { normalizeCustomerPo } from "../../../lib/customerPo";
import { claimColumns, claimDraftFromInvoice, emptyClaimDraft, type ClaimDraft } from "../../../lib/progressClaim";
import { CustomerPoField } from "../../../components/finance/customer-po-field";
import { ProgressClaimFields } from "../../../components/finance/progress-claim-fields";
import { userMessage, QUEUED_MESSAGE } from "../../../lib/userMessage";
import { toast } from "../../../components/Toast";
import { hoursLinesRemoved, HOURS_LINE_REMOVED_MESSAGE } from "../../../lib/invoiceHours";

export default function EditInvoiceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const finance = useFinance();
  const writeOutcome = useWriteOutcome();
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState<Date | null>(null);
  const [showDate, setShowDate] = useState(false);
  const [items, setItems] = useState<EditableItem[]>([]);
  const [notes, setNotes] = useState("");
  const [existingItemIds, setExistingItemIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [customerPo, setCustomerPo] = useState("");
  const [jobPos, setJobPos] = useState<InvoicePo[]>([]);
  const [claim, setClaim] = useState<ClaimDraft>(emptyClaimDraft);

  const load = useCallback(async () => {
    // getInvoice now THROWS on a failed query. Without this catch the throw
    // skips setLoading(false) and the edit form spins forever; with it, a
    // failure is reported instead of being mistaken for "Invoice not found."
    try {
      setError(null);
      const inv = await getInvoice(id);
      setInvoice(inv);
      if (inv) {
        setTitle(inv.title);
        setDueDate(inv.due_date ? new Date(inv.due_date) : null);
        setNotes(inv.notes ?? "");
        setExistingItemIds(inv.invoice_items.map((i) => i.id));
        setItems(inv.invoice_items.map((i) => ({ key: `x-${i.id}`, name: i.name, description: i.description ?? "", quantity: String(i.quantity), unit_price: String(i.unit_price), source: i.source })));
        setCustomerPo(inv.customer_po ?? "");
        setClaim(claimDraftFromInvoice(inv));
        // The job's POs: a convenience for the picker, never a reason to fail the form.
        if (inv.job_id) getInvoiceJobPos(inv.job_id).then((jp) => setJobPos(pricedPos(jp.pos))).catch(() => {});
      }
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  function onDateChange(event: DateTimePickerEvent, selected?: Date) {
    setShowDate(Platform.OS === "ios");
    if (event.type === "set" && selected) setDueDate(selected);
  }

  async function save() {
    if (saving || !finance.ready) return;
    const lineItems = items.filter((i) => i.name.trim()).map((i) => ({ name: i.name.trim(), description: i.description.trim() || null, quantity: parseFloat(i.quantity) || 0, unitPrice: parseFloat(i.unit_price) || 0, source: i.source ?? null }));
    if (!title.trim()) { Alert.alert("Title required", "Enter an invoice title."); return; }
    if (lineItems.length === 0) { Alert.alert("Line items required", "Add at least one named line item."); return; }
    // An hours line blanked or deleted here would leave its time entries billed
    // on this invoice but never charged: the un-bill is web-only (lib/invoiceHours.ts).
    if (hoursLinesRemoved(invoice?.invoice_items ?? [], lineItems)) { Alert.alert("Hours lines", HOURS_LINE_REMOVED_MESSAGE); return; }
    const claimCols = claimColumns(claim);
    if (!claimCols.ok) { Alert.alert("Progress claim", claimCols.error); return; }
    setSaving(true);
    try {
      const { synced } = await finance.editInvoice({ invoiceId: id, title: title.trim(), dueDateIso: dueDate ? localDateKey(dueDate) : null, notes: notes.trim() || null, existingItemIds, items: lineItems, customerPo: normalizeCustomerPo(customerPo), claim: claimCols.columns });
      if (!synced) {
        // The detail is read from the local DB, which the outbox does not touch
        // until the write reaches the server — so it will still show the OLD
        // figures. Say so rather than let that read like a saved edit.
        toast.success(QUEUED_MESSAGE);
        router.replace(`/invoices/${id}`);
      } else if ((await writeOutcome(id)) === "failed") {
        // Online but the server rejected the update. Stay on the form with the
        // edits still in it: leaving for the detail would show the pre-edit
        // invoice as though it were what was just saved.
        Alert.alert("Couldn't save the changes", "The server rejected them — they're queued and will retry. Check the sync status for details.");
      } else {
        router.replace(`/invoices/${id}`);
      }
    } catch (e) {
      // A rejected save used to be discarded here: the button went back to
      // "Save changes" and the user stayed on a form they believed had saved.
      toast.error(`Couldn't save the invoice: ${userMessage(e, "Please try again.")}`);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <View style={styles.center}><Stack.Screen options={{ title: "Edit Invoice" }} /><ActivityIndicator size="large" color={colors.blue600} /></View>;
  }
  // Checked BEFORE "Invoice not found." — a failed read must never be shown as a
  // missing invoice. That confusion is the entire bug.
  if (error) {
    return (
      <View style={styles.container}>
        <Stack.Screen options={{ title: "Edit Invoice" }} />
        <ScreenError
          error={error}
          onRetry={() => {
            setLoading(true);
            void load();
          }}
        />
      </View>
    );
  }
  if (!invoice) {
    return <View style={styles.center}><Stack.Screen options={{ title: "Edit Invoice" }} /><Text style={styles.muted}>Invoice not found.</Text></View>;
  }

  return (
    <ScrollView automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: `Edit ${formatInvoiceNumber(invoice.invoice_number)}` }} />

      <Text style={styles.label}>Customer</Text>
      <View style={styles.readonly}><Text style={styles.readonlyText}>{invoice.customers?.name ?? "—"}</Text></View>

      <Text style={styles.label}>Title</Text>
      <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholderTextColor={colors.slate400} />

      <Text style={styles.label}>Due date (optional)</Text>
      <TouchableOpacity style={styles.selector} onPress={() => setShowDate(true)}>
        <Text style={[styles.selectorText, !dueDate && styles.placeholder]}>{dueDate ? dueDate.toLocaleDateString("en-AU") : "No due date"}</Text>
        <Ionicons name="calendar-outline" size={16} color={colors.slate400} />
      </TouchableOpacity>
      {showDate && <DateTimePicker value={dueDate ?? new Date()} mode="date" onChange={onDateChange} />}

      <CustomerPoField value={customerPo} onChange={setCustomerPo} pos={jobPos} />

      <Text style={[styles.label, { marginTop: 18 }]}>Line items</Text>
      <LineItemsEditor items={items} onChange={setItems} />

      <ProgressClaimFields
        value={claim}
        onChange={setClaim}
        jobId={invoice.job_id}
        currentInvoiceId={invoice.id}
        subtotal={computeTotals(items.filter((i) => i.name.trim()).map((i) => ({ name: i.name, quantity: parseFloat(i.quantity) || 0, unitPrice: parseFloat(i.unit_price) || 0 }))).subtotal}
        jobPoTotal={jobPos.reduce((s, p) => s + Number(p.total_value || 0), 0) || null}
        builderPo={claimBuilderPo(jobPos, poForCustomerPo(jobPos, customerPo))}
      />

      <Text style={[styles.label, { marginTop: 18 }]}>Notes (optional)</Text>
      <TextInput style={[styles.input, styles.multiline]} value={notes} onChangeText={setNotes} placeholderTextColor={colors.slate400} multiline />

      <TouchableOpacity style={[styles.saveBtn, saving && styles.saveBtnDisabled]} onPress={save} disabled={saving}>
        <Text style={styles.saveText}>{saving ? "Saving…" : "Save changes"}</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg },
  muted: { fontSize: 13, color: colors.slate500 },
  label: { fontSize: 12, fontWeight: "700", color: colors.slate500, textTransform: "uppercase", marginBottom: 6, marginTop: 10 },
  readonly: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, backgroundColor: colors.slate100 },
  readonlyText: { fontSize: 14, color: colors.slate700, fontWeight: "500" },
  selector: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, backgroundColor: colors.card },
  selectorText: { fontSize: 14, color: colors.slate900, fontWeight: "500" },
  placeholder: { color: colors.slate400, fontWeight: "400" },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, backgroundColor: colors.card, color: colors.slate900 },
  multiline: { minHeight: 64, textAlignVertical: "top" },
  saveBtn: { backgroundColor: colors.blue600, borderRadius: 10, paddingVertical: 14, alignItems: "center", marginTop: 22 },
  saveBtnDisabled: { opacity: 0.6 },
  saveText: { color: "#fff", fontWeight: "700", fontSize: 15 },
});
