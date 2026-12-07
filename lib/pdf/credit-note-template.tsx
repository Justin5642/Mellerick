import { Document, Page, Text, View, StyleSheet, Image } from "@react-pdf/renderer";
import { billingName, invoiceAttention } from "@/lib/customer-billing";
import { billingAddressLines } from "@/lib/customer-address";
import { formatDate } from "@/lib/date";
import { formatInvoiceNumber } from "@/lib/utils";
import type { JobSite } from "@/lib/job-site";
import { creditReasonLabel, formatCreditNumber } from "@/lib/credit-notes";

// The credit note PDF (0139, a draft until applied). Laid out like the invoice
// (lib/pdf/document-template.tsx) so the builder's accounts team files it the
// same way: our details, the amount and date boxes, "CREDIT NOTE NO. CN-…",
// who it's to, the job box with their order number, then WHY and the lines,
// and a reconciliation of the invoice it reduces.

const pdfDateOpts: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric" };
const money = (n: number) => `$${n.toFixed(2)}`;

const GREY = "#8a8f98";
const LIGHT = "#e5e7eb";
const INK = "#1e293b";
const RED = "#b91c1c";

const styles = StyleSheet.create({
  page: { paddingTop: 36, paddingBottom: 48, paddingHorizontal: 36, fontSize: 9.5, fontFamily: "Helvetica", color: INK },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 14 },
  logo: { width: 170, height: 70, objectFit: "contain" },
  businessName: { fontSize: 13, fontFamily: "Helvetica-Bold" },
  businessBlock: { fontSize: 9, lineHeight: 1.35, width: 170 },
  boxes: { flexDirection: "row", alignSelf: "flex-end", border: `0.75pt solid ${GREY}`, borderRadius: 2, marginBottom: 12 },
  box: { width: 90, paddingVertical: 4, alignItems: "center" },
  boxShaded: { backgroundColor: GREY },
  boxLabel: { fontSize: 6.5, textTransform: "uppercase", marginBottom: 3 },
  boxValue: { fontSize: 11, fontFamily: "Helvetica-Bold" },
  title: { alignSelf: "flex-end", fontSize: 12.5, fontFamily: "Helvetica-Bold", marginBottom: 8, textAlign: "right" },
  voidBanner: { alignSelf: "flex-end", color: RED, fontFamily: "Helvetica-Bold", fontSize: 11, marginBottom: 8 },
  partyRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 18 },
  billTo: { paddingLeft: 22, paddingTop: 6, maxWidth: 220, lineHeight: 1.35 },
  billToName: { fontSize: 10 },
  jobBox: { width: 230, backgroundColor: LIGHT, borderRadius: 2, padding: 8 },
  jobRow: { flexDirection: "row", marginBottom: 2 },
  jobLabel: { width: 72, fontFamily: "Helvetica-Bold", fontSize: 8.5 },
  jobValue: { flex: 1, fontSize: 8.5, lineHeight: 1.3 },
  whyBlock: { marginBottom: 14, lineHeight: 1.4, borderLeft: `2pt solid ${GREY}`, paddingLeft: 8 },
  sectionHead: { fontFamily: "Helvetica-Bold", marginBottom: 2 },
  tableHeaderRow: { flexDirection: "row", borderBottom: `0.75pt solid ${GREY}`, paddingBottom: 4, marginBottom: 2 },
  tableHeaderCell: { fontSize: 7.5, color: GREY, textTransform: "uppercase" },
  tableRow: { flexDirection: "row", paddingVertical: 5, borderBottom: `0.5pt solid ${LIGHT}` },
  colItem: { flex: 3, paddingRight: 8 },
  colQty: { flex: 0.7, textAlign: "right" },
  colPrice: { flex: 1, textAlign: "right" },
  colTotal: { flex: 1, textAlign: "right" },
  itemName: { fontFamily: "Helvetica-Bold" },
  itemDesc: { marginTop: 1, color: "#475569" },
  totalsWrap: { flexDirection: "row", justifyContent: "flex-end", borderTop: `0.75pt solid ${INK}`, borderBottom: `0.75pt solid ${INK}`, marginTop: 18, paddingVertical: 4 },
  totals: { width: 260 },
  totalRow: { flexDirection: "row", justifyContent: "flex-end", paddingVertical: 0.8 },
  totalLabel: { fontFamily: "Helvetica-Bold", textAlign: "right", width: 160, marginRight: 14 },
  totalValue: { width: 70, textAlign: "right" },
  recon: { marginTop: 16, backgroundColor: LIGHT, borderRadius: 2, padding: 8 },
  reconTitle: { fontFamily: "Helvetica-Bold", fontSize: 8.5, textTransform: "uppercase", marginBottom: 5 },
  reconRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 1 },
  reconBold: { fontFamily: "Helvetica-Bold" },
  note: { marginTop: 14, fontSize: 8.5, color: "#475569", lineHeight: 1.4 },
  footer: { position: "absolute", bottom: 22, left: 36, right: 36, fontSize: 7.5, color: GREY, textAlign: "center" },
});

export interface CreditNotePdfProps {
  creditNumber: number | string;
  issuedOn: string;
  reason: string;
  description: string;
  status: string;
  voidReason?: string | null;
  invoiceNumber: number | string;
  customer: { name: string; company?: string | null; email?: string | null; phone?: string | null; billing_address?: string | null };
  contactName?: string | null;
  jobSite?: JobSite | null;
  poNumber?: string | null;
  lines: { name: string; description?: string | null; quantity: number; unit_price: number; amount: number }[];
  subtotal: number;
  taxAmount: number;
  total: number;
  /** The invoice it reduces, inc GST, and every live credit on it (this one included). */
  invoiceTotal: number;
  creditedToDate: number;
  amountPaid: number;
  business: {
    name: string;
    abn?: string;
    address?: string;
    phone?: string;
    email?: string;
  };
  logo?: { data: Buffer; format: "png" | "jpg" };
}

export function CreditNotePdf(p: CreditNotePdfProps) {
  const number = formatCreditNumber(p.creditNumber);
  const invoiceNo = formatInvoiceNumber(p.invoiceNumber);
  const addressLines = (p.business.address ?? "").split(/,\s*/).filter(Boolean);
  const attention = invoiceAttention(p.customer, p.contactName ?? null);
  const net = Math.round((p.invoiceTotal - p.creditedToDate) * 100) / 100;
  const owing = Math.max(0, Math.round((net - p.amountPaid) * 100) / 100);
  const isVoid = p.status === "void";

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.headerRow}>
          {p.logo ? <Image src={p.logo} style={styles.logo} /> : <Text style={styles.businessName}>{p.business.name}</Text>}
          <View style={styles.businessBlock}>
            {addressLines.map((l, i) => <Text key={i}>{l}</Text>)}
            {p.business.email && <Text>{p.business.email}</Text>}
            {p.business.phone && <Text>Tel. {p.business.phone}</Text>}
            {p.business.abn && <Text>ABN {p.business.abn}</Text>}
          </View>
        </View>

        <View style={styles.boxes}>
          <View style={styles.box}>
            <Text style={styles.boxLabel}>Credit date</Text>
            <Text style={styles.boxValue}>{formatDate(p.issuedOn, pdfDateOpts)}</Text>
          </View>
          <View style={[styles.box, styles.boxShaded]}>
            <Text style={[styles.boxLabel, { color: "#fff" }]}>Amount credited</Text>
            <Text style={[styles.boxValue, { color: "#fff" }]}>{money(p.total)}</Text>
          </View>
          <View style={styles.box}>
            <Text style={styles.boxLabel}>Against invoice</Text>
            <Text style={styles.boxValue}>{invoiceNo}</Text>
          </View>
        </View>

        <Text style={styles.title}>ADJUSTMENT NOTE / CREDIT NOTE NO. {number}</Text>
        {isVoid && <Text style={styles.voidBanner}>VOID{p.voidReason ? ` — ${p.voidReason}` : ""}</Text>}

        <View style={styles.partyRow}>
          <View style={styles.billTo}>
            <Text style={styles.billToName}>{billingName(p.customer)}</Text>
            {attention && <Text>Attn: {attention}</Text>}
            {billingAddressLines(p.customer.billing_address).map((line, i) => <Text key={`a-${i}`}>{line}</Text>)}
            {p.customer.email && <Text>{p.customer.email}</Text>}
          </View>
          <View style={styles.jobBox}>
            <View style={styles.jobRow}>
              <Text style={styles.jobLabel}>Job Name:</Text>
              <Text style={styles.jobValue}>{p.jobSite?.lines.length ? p.jobSite.lines.join(", ") : "—"}</Text>
            </View>
            <View style={styles.jobRow}>
              <Text style={styles.jobLabel}>Order No.:</Text>
              <Text style={styles.jobValue}>{p.poNumber ?? ""}</Text>
            </View>
            {p.jobSite?.jobNumber ? (
              <View style={styles.jobRow}>
                <Text style={styles.jobLabel}>Job No.:</Text>
                <Text style={styles.jobValue}>{p.jobSite.jobNumber}</Text>
              </View>
            ) : null}
            <View style={styles.jobRow}>
              <Text style={styles.jobLabel}>Invoice No.:</Text>
              <Text style={styles.jobValue}>{invoiceNo}</Text>
            </View>
          </View>
        </View>

        <View style={styles.whyBlock}>
          <Text style={styles.sectionHead}>Reason for credit: {creditReasonLabel(p.reason)}</Text>
          <Text>{p.description}</Text>
        </View>

        <View>
          <View style={styles.tableHeaderRow}>
            <Text style={[styles.colItem, styles.tableHeaderCell]}>Credited</Text>
            <Text style={[styles.colQty, styles.tableHeaderCell]}>Qty</Text>
            <Text style={[styles.colPrice, styles.tableHeaderCell]}>Unit Price</Text>
            <Text style={[styles.colTotal, styles.tableHeaderCell]}>Amount</Text>
          </View>
          {p.lines.map((l, i) => (
            <View key={i} style={styles.tableRow} wrap={false}>
              <View style={styles.colItem}>
                <Text style={styles.itemName}>{l.name}</Text>
                {l.description ? <Text style={styles.itemDesc}>{l.description}</Text> : null}
              </View>
              <Text style={styles.colQty}>{l.quantity}</Text>
              <Text style={styles.colPrice}>{money(l.unit_price)}</Text>
              <Text style={styles.colTotal}>{money(l.amount)}</Text>
            </View>
          ))}
        </View>

        <View style={styles.totalsWrap} wrap={false}>
          <View style={styles.totals}>
            <View style={styles.totalRow}><Text style={styles.totalLabel}>Credit ex GST</Text><Text style={styles.totalValue}>{money(p.subtotal)}</Text></View>
            <View style={styles.totalRow}><Text style={styles.totalLabel}>GST</Text><Text style={styles.totalValue}>{money(p.taxAmount)}</Text></View>
            <View style={styles.totalRow}><Text style={styles.totalLabel}>Total credit inc GST</Text><Text style={styles.totalValue}>{money(p.total)}</Text></View>
          </View>
        </View>

        {!isVoid && (
          <View style={styles.recon} wrap={false}>
            <Text style={styles.reconTitle}>Invoice {invoiceNo} after credits</Text>
            <View style={styles.reconRow}><Text>Invoice total inc GST</Text><Text>{money(p.invoiceTotal)}</Text></View>
            <View style={styles.reconRow}><Text>Credits to date (this one included)</Text><Text>-{money(p.creditedToDate)}</Text></View>
            <View style={styles.reconRow}><Text style={styles.reconBold}>Invoice now</Text><Text style={styles.reconBold}>{money(net)}</Text></View>
            <View style={styles.reconRow}><Text>Paid so far</Text><Text>{money(p.amountPaid)}</Text></View>
            <View style={styles.reconRow}><Text style={styles.reconBold}>Still to pay</Text><Text style={styles.reconBold}>{money(owing)}</Text></View>
          </View>
        )}

        <Text style={styles.note}>
          This credit note reduces invoice {invoiceNo}{p.poNumber ? ` (your order ${p.poNumber})` : ""} by {money(p.total)} inc GST.
          Please apply it against that invoice. Questions? Just reply to the email this came with.
        </Text>

        <Text style={styles.footer} render={({ pageNumber, totalPages }) => `${number} · Page ${pageNumber}/${totalPages}`} fixed />
      </Page>
    </Document>
  );
}
