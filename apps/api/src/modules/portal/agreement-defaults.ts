import type { AgreementSection, AgreementSummaryRow } from "@tavelle/contracts";

export type SeedAgreementTemplate = {
  code: string;
  version: string;
  name: string;
  subtitle: string;
  summaryRows: AgreementSummaryRow[];
  sections: AgreementSection[];
  footerNote: string;
};

/**
 * Default Master Services Agreement (DS-MSA-001 v0.2) pre-loaded for testing
 * and onboarding. Businesses can edit it or add SOW / service schedules later.
 */
export const DEFAULT_MSA_TEMPLATE: SeedAgreementTemplate = {
  code: "DS-MSA-001",
  version: "0.2",
  name: "Master Services Agreement",
  subtitle:
    "General terms for professional services provided by Dispatch Sites. Project scope, fees and delivery commitments are agreed separately.",
  summaryRows: [
    {
      topic: "Engagement",
      terms: "One master agreement; additional projects and service plans are approved separately.",
      clauses: "§ 1–3",
    },
    {
      topic: "Fees",
      terms: "50% standard project deposit; balance on completion before launch. Invoices due in 7 days.",
      clauses: "§ 4",
    },
    {
      topic: "Cancellation",
      terms: "Completed work and reasonable committed costs are reconciled against the deposit.",
      clauses: "§ 4, 10",
    },
    {
      topic: "Ownership",
      terms:
        "Client owns paid-for custom deliverables, domains and data; Dispatch Sites retains reusable technology. Client warrants rights to supplied materials.",
      clauses: "§ 5",
    },
    {
      topic: "Support",
      terms:
        "7-day review; 30-day defect rectification from launch or final delivery if no launch; ongoing support as agreed.",
      clauses: "§ 3, 9",
    },
    {
      topic: "Liability",
      terms:
        "Lawful contractual limits and a client-materials IP indemnity apply. Mandatory consumer rights are preserved.",
      clauses: "§ 5, 9",
    },
    {
      topic: "Security",
      terms: "Tavelle supports secure credential exchange, project approvals, and agreement records.",
      clauses: "§ 6–8",
    },
    {
      topic: "Termination",
      terms: "Either party may end the MSA on 30 days’ written notice; standard handover is included.",
      clauses: "§ 10–13",
    },
  ],
  sections: [
    {
      number: "01",
      label: "SECTIONS 01–03 · ENGAGEMENT AND DELIVERY",
      title: "Agreement and parties",
      clauses: [
        {
          number: "1.1",
          heading: "Parties.",
          body: "Dispatch Sites is Prince Chukwunyere Ukaegbu, a sole trader trading as Dispatch Sites, identified in section 13. The Client is the person or legal entity identified in that section. HyperLynx is a brand identifier in this agreement, not a separate contracting party.",
        },
        {
          number: "1.2",
          heading: "Duration.",
          body: "This MSA takes effect on acceptance by both parties and continues until terminated under section 10. It does not require the Client to order any further services.",
        },
        {
          number: "1.3",
          heading: "Engagement documents.",
          body: "A Statement of Work (SOW) records project scope, deliverables, acceptance criteria, fees, dependencies and milestones. For managed or subscription services, an Ongoing Services Agreement or other agreed service schedule defines the plan, recurring charges and service terms. These documents form part of the agreement when accepted.",
        },
      ],
    },
    {
      number: "02",
      label: "",
      title: "Commissioning services",
      clauses: [
        {
          number: "2.1",
          heading: "Authority to start.",
          body: "Dispatch Sites starts an engagement after both parties accept its SOW or service schedule and any agreed initial payment has been received. Acceptance can be recorded through Tavelle or another mutually agreed written method.",
        },
        {
          number: "2.2",
          heading: "Scope and changes.",
          body: "Only agreed deliverables are included. Requests outside the agreed scope, including additional revisions or new features, are separately quoted or charged at an agreed hourly rate. Dispatch Sites must obtain written Client approval for additional fees before undertaking chargeable changes.",
        },
        {
          number: "2.3",
          heading: "Delivery team.",
          body: "Dispatch Sites may engage suitable contractors or specialist providers, remains responsible for its contractual obligations and requires appropriate confidentiality, intellectual property and security commitments.",
        },
      ],
    },
    {
      number: "03",
      label: "",
      title: "Delivery and responsibilities",
      clauses: [
        {
          number: "3.1",
          heading: "Mutual obligations.",
          body: "Dispatch Sites will exercise reasonable care and skill, communicate progress and provide the agreed deliverables. The Client will nominate an authorised contact, provide timely and accurate materials, lawful access, feedback and approvals, and tell Dispatch Sites of material changes.",
        },
        {
          number: "3.2",
          heading: "Client-caused delays.",
          body: "If an agreed dependency is overdue, Dispatch Sites will notify the Client of the effect on the schedule. The intended extension is two calendar days per calendar day overdue, to the extent reasonably required by the affected work and rescheduling. Dispatch Sites will communicate a revised target date and mitigate avoidable delay. Delays caused by Dispatch Sites are not attributed to the Client.",
        },
        {
          number: "3.3",
          heading: "Unresponsive clients.",
          body: "After a missed deadline Dispatch Sites will send a reminder. After 7 calendar days without a response it may issue a formal suspension notice; after 14 calendar days without a response it may pause affected work and reasonably reschedule it when the Client re-engages.",
        },
        {
          number: "3.4",
          heading: "Review and launch.",
          body: "The Client has 7 calendar days from delivery for review to approve the deliverables or identify material non-conformities against the SOW. Approval is recorded through Tavelle or in writing. Dispatch Sites will seek formal approval before launch; silence alone is not approval. Defects are handled under section 9, rather than charged as revisions.",
        },
      ],
    },
    {
      number: "04",
      label: "SECTION 04 · COMMERCIAL TERMS",
      title: "Fees and payments",
      clauses: [
        {
          number: "4.1",
          heading: "Pricing model.",
          body: "Initial development is normally fixed-price. Hosting, maintenance and software services may be charged on a recurring basis. Hourly or separately quoted fees apply to approved work outside the agreed scope. The applicable SOW or service schedule specifies all charges, inclusions and billing dates in Australian dollars, including GST treatment and total GST-inclusive amounts where required.",
        },
        {
          number: "4.2",
          heading: "Project payment.",
          body: "Unless the SOW provides otherwise, 50% of the agreed project fee is payable before commencement. The remaining 50% is payable on completion of the agreed deliverables and before production launch or hosting. Where there is a genuine material defect or payment dispute, the parties will work to resolve it promptly; undisputed amounts remain payable.",
        },
        {
          number: "4.3",
          heading: "Invoices.",
          body: "Invoices are due 7 calendar days from issue unless otherwise stated in the accepted engagement document. Recurring services are invoiced in advance as agreed. Dispatch Sites does not charge interest for overdue payments.",
        },
        {
          number: "4.4",
          heading: "Overdue amounts.",
          body: "If an undisputed amount is overdue, Dispatch Sites may issue written notice and allow a reasonable opportunity to pay before suspending affected work. Any interruption of live hosting is governed by the service schedule, applicable law and proportionate notice. Dispatch Sites will not withhold Client-owned data or credentials as leverage.",
        },
        {
          number: "4.5",
          heading: "External expenses.",
          body: "Standard infrastructure costs included in a managed hosting plan are covered by the agreed subscription. Additional advertising spend, premium software, third-party subscriptions or other expenses outside agreed inclusions require prior written approval. Third-party price changes affecting the Client’s fees require notice and mutual agreement.",
        },
      ],
    },
    {
      number: "04A",
      label: "",
      title: "Voluntary project cancellation",
      clauses: [
        {
          number: "4.6",
          heading: "Fair reconciliation.",
          body: "The Client may cancel an active project for convenience by written notice. Dispatch Sites may recover the value of services actually completed, reasonable and demonstrable non-recoverable commitments made for that project, and reasonable administration or cancellation costs not already included in those amounts. The SOW may set an agreed milestone valuation or reconciliation rate to establish the value of incomplete work.",
        },
        {
          number: "4.7",
          heading: "Applying the deposit.",
          body: "Amounts already paid are credited against the reconciliation in section 4.6. The deposit may be retained up to the justified amount, including the full deposit if that amount reaches or exceeds it. No deposit is automatically forfeited merely because a period has elapsed. Any unearned balance is refunded; a justified shortfall may be invoiced. The total service value charged cannot exceed the agreed project fee plus approved expenses or changes; costs are not double-counted.",
        },
        {
          number: "4.8",
          heading: "Cancellation statement.",
          body: "Dispatch Sites will supply an itemised reconciliation, taking reasonable steps to avoid or mitigate costs. This procedure does not override rights to cancel, refunds, compensation or other remedies under law, including if Dispatch Sites breaches the agreement or a statutory cooling-off right applies.",
        },
      ],
    },
    {
      number: "05",
      label: "SECTIONS 05–06 · OWNERSHIP AND CONFIDENTIALITY",
      title: "Intellectual property and ownership",
      clauses: [
        {
          number: "5.1",
          heading: "Client materials and indemnity.",
          body: "The Client retains ownership of its supplied materials, branding, data and IP, and permits their use solely for the agreed services. The Client warrants it has the necessary rights and permissions. To the extent lawful and reasonable, the Client indemnifies Dispatch Sites for reasonable direct losses and defence costs from third-party IP claims to the extent caused by breach of this warranty. Dispatch Sites must promptly notify the Client, allow reasonable participation in the defence and mitigate loss. The indemnity excludes losses caused by Dispatch Sites’ negligence, infringement, unauthorised use or other breach. Statutory rights are unaffected.",
        },
        {
          number: "5.2",
          heading: "Custom deliverables and moral rights.",
          body: "Once all undisputed engagement fees are paid, Dispatch Sites assigns its IP rights in custom deliverables to the Client, excluding background technology and third-party material. It will secure necessary contributor rights and document the assignment. To the extent permitted by law, Dispatch Sites consents, and will obtain necessary written contributor consents, to the Client and its authorised providers editing, adapting, maintaining, migrating, combining or omitting attribution from the deliverables. This consent does not transfer moral rights or authorise false attribution.",
        },
        {
          number: "5.3",
          heading: "Background technology.",
          body: "Existing code, libraries, components, templates, development methods, tools, platforms (including Tavelle), general know-how and reusable or independently developed technology remain the property of their respective owners. Dispatch Sites may reuse non-client-specific techniques and components, provided it does not disclose Client confidential information.",
        },
        {
          number: "5.4",
          heading: "Embedded technology.",
          body: "Where Dispatch Sites-owned background technology is embedded in paid-for custom deliverables, Dispatch Sites grants the Client a perpetual, non-exclusive, royalty-free licence to use, maintain and modify that technology as part of those deliverables, including through a replacement provider. This does not transfer ownership of the underlying technology or grant standalone distribution rights. Separate hosted software and subscription entitlements remain governed by their service terms.",
        },
        {
          number: "5.5",
          heading: "Source and portability.",
          body: "The Client may request the source code and available deployment assets for paid-for custom deliverables and may migrate to another provider. Dispatch Sites will identify material third-party licence restrictions and exclude its internal tools, secrets and unrelated proprietary systems. Standard handover is included under section 10.",
        },
        {
          number: "5.6",
          heading: "Development credit and portfolio.",
          body: "A discreet Dispatch Sites development credit will be included on websites unless the Client opts out or requests removal. Dispatch Sites may request permission to publish a project in its portfolio; publication requires the Client’s approval. No confidential information is disclosed without authorisation.",
        },
      ],
    },
    {
      number: "06",
      label: "",
      title: "Confidential information",
      clauses: [
        {
          number: "6.1",
          heading: "Mutual protection.",
          body: "Each party will use the other’s confidential information only for the purposes of this agreement and share it only with authorised people who need access and are bound by appropriate obligations. Both parties will apply reasonable safeguards.",
        },
        {
          number: "6.2",
          heading: "Exceptions and duration.",
          body: "Information that is lawfully public, independently developed, already lawfully known or lawfully obtained without confidentiality restrictions is excluded. Legally required disclosures are permitted, with notice where lawful. Confidentiality continues after termination for as long as the information remains confidential.",
        },
      ],
    },
    {
      number: "07",
      label: "SECTIONS 07–08 · SYSTEMS AND DATA",
      title: "Data, credentials and security",
      clauses: [
        {
          number: "7.1",
          heading: "Tavelle.",
          body: "Dispatch Sites uses Tavelle, a HyperLynx product, as its primary client portal for service communications, approvals, agreement records and secure credential exchange. Clients can access and download accepted agreements and applicable project records. Alternative reasonable channels may be arranged if Tavelle is unavailable.",
        },
        {
          number: "7.2",
          heading: "Secure access.",
          body: "Dispatch Sites will use Tavelle’s secure access functionality or another mutually approved secure method to request, receive and manage credentials. Where practicable, delegated accounts, least-privilege permissions and multi-factor authentication will be used. Credentials will not be requested through ordinary email or other unsecured messages. Both parties will protect access and notify the other promptly of suspected compromise.",
        },
        {
          number: "7.3",
          heading: "Client data.",
          body: "Client data remains under the Client’s control. Dispatch Sites will use it only for agreed services, authorised support, lawful recordkeeping and other expressly authorised purposes, and will apply reasonable technical and organisational safeguards. It will handle personal information in accordance with applicable privacy and data protection laws.",
        },
        {
          number: "7.4",
          heading: "Sensitive information.",
          body: "Before a project requires access to health, financial, employee or similarly sensitive records, the parties will agree appropriate data-handling and security requirements in writing. The Client must tell Dispatch Sites about such requirements before access is provided; Dispatch Sites may decline access until suitable safeguards are in place.",
        },
        {
          number: "7.5",
          heading: "Incidents and retention.",
          body: "Dispatch Sites will take reasonable steps to investigate and contain security incidents affecting Client data, notify the Client without undue delay when an incident materially affects it, and cooperate with legally required notifications. On termination, relevant Client data and access will be returned, exported or revoked, with remaining copies deleted when no longer reasonably required, subject to lawful retention and backup cycles.",
        },
        {
          number: "7.6",
          heading: "AI-assisted development.",
          body: "Dispatch Sites may use AI tools for authorised project briefs, website content and source code. Credentials, secrets, live customer records and sensitive personal information will not be submitted to external AI development tools; personal information must be excluded or de-identified. Confidential material may be processed only as necessary through approved tools with verified access, retention and no-training safeguards, subject to section 6 and applicable law. Dispatch Sites remains responsible for human review, security and delivery.",
        },
      ],
    },
    {
      number: "08",
      label: "",
      title: "Third-party services",
      clauses: [
        {
          number: "8.1",
          heading: "Account ownership.",
          body: "Client-specific domains and third-party accounts will ordinarily be registered in the Client’s name and may be managed by Dispatch Sites with permission. Shared infrastructure accounts may be held by Dispatch Sites when reasonably required by a managed service, with Client access and export rights documented.",
        },
        {
          number: "8.2",
          heading: "Dependencies.",
          body: "The Client acknowledges that external providers may impose independent licence terms, availability limits and technical changes. Dispatch Sites will disclose material dependencies, exercise reasonable care when selecting and managing them, and communicate material impacts. Managed hosting, backups, maintenance and support commitments are defined in the relevant service schedule.",
        },
      ],
    },
    {
      number: "09",
      label: "SECTION 09 · QUALITY AND LIABILITY",
      title: "Defects and statutory rights",
      clauses: [
        {
          number: "9.1",
          heading: "Defect rectification.",
          body: "Dispatch Sites will rectify defects in its delivered services reported within 30 calendar days of production launch or, where there is no launch, final delivery. A defect is a failure to conform to the agreed requirements attributable to Dispatch Sites; new features, changed requirements and problems caused by unrelated or unauthorised modifications are not included. Work outside this commitment may be separately quoted.",
        },
        {
          number: "9.2",
          heading: "Making a claim.",
          body: "Contact Dispatch Sites using the email, phone or address in section 13, or through Tavelle, with the affected engagement and a description of the issue. Dispatch Sites will assess the issue and arrange reasonable rectification of covered defects at no charge. The Client should provide reasonable access and details. Dispatch Sites bears reasonable expenses associated with covered claims; contact Dispatch Sites to arrange or request reimbursement with supporting receipts. These benefits are additional to rights and remedies available under law.",
        },
      ],
      callout: {
        title: "Australian Consumer Law — services warranty notice",
        body: "Our services come with guarantees that cannot be excluded under the Australian Consumer Law. For major failures with the service, you are entitled: to cancel your service contract with us; and to a refund for the unused portion, or to compensation for its reduced value. You are also entitled to be compensated for any other reasonably foreseeable loss or damage. If the failure does not amount to a major failure, you are entitled to have problems with the service rectified in a reasonable time and, if this is not done, to cancel your contract and obtain a refund for the unused portion of the contract.",
      },
    },
    {
      number: "09A",
      label: "",
      title: "Allocation of risk",
      clauses: [
        {
          number: "9.3",
          heading: "Liability cap.",
          body: "To the extent lawful and reasonable, Dispatch Sites’ aggregate liability arising from an affected fixed-price engagement is limited to the fees paid or payable under its SOW. For recurring services, the cap is six months of contracted fees for the affected service. Where both apply to the same incident, the higher relevant cap applies. Where section 64A of the Australian Consumer Law permits and reliance is fair and reasonable, liability for breach of an applicable service guarantee is limited to re-performing the services or paying the reasonable cost of re-performance.",
        },
        {
          number: "9.4",
          heading: "Excluded loss and exceptions.",
          body: "To the extent lawful and reasonable, neither party is liable for indirect or consequential losses, such as anticipated profit or goodwill. Liability is reduced to the extent the other party caused or failed reasonably to mitigate the loss. Nothing limits liabilities that cannot lawfully be limited, or liability for fraud, wilful misconduct, or death or personal injury caused by negligence. Accrued undisputed payment obligations are not capped.",
        },
        {
          number: "9.5",
          heading: "Third parties and outcomes.",
          body: "Dispatch Sites is not responsible to the extent loss is caused by events outside its reasonable control, unrelated third-party failures, or unauthorised alterations; this does not excuse its own failure to exercise reasonable care. Unless expressly agreed, it does not guarantee commercial results, lead volumes, revenue or search rankings.",
        },
      ],
    },
    {
      number: "10",
      label: "SECTIONS 10–12 · TERMINATION AND GOVERNANCE",
      title: "Termination and transition",
      clauses: [
        {
          number: "10.1",
          heading: "Ordinary termination.",
          body: "Either party may terminate the MSA on 30 calendar days’ written notice. No new engagements may start; active SOWs and service schedules continue until completed or terminated under their terms, unless agreed otherwise.",
        },
        {
          number: "10.2",
          heading: "Breach.",
          body: "Either party may give written notice of a material breach and a reasonable remedy period (ordinarily 14 calendar days). If not remedied, the affected engagement or MSA may be terminated by written notice. Immediate proportionate action is permitted for safety, security, law or serious irremediable breach. Statutory rights remain available.",
        },
        {
          number: "10.3",
          heading: "Settlement.",
          body: "On termination for convenience, the parties reconcile services, approved costs and payments under section 4. On termination for breach or under a statutory right, remedies and refunds follow the agreement and applicable law. If the engagement ends by mutual agreement or Dispatch Sites exercises a contractual right to terminate for convenience, it will refund unearned fees and provide paid-for deliverables.",
        },
        {
          number: "10.4",
          heading: "Standard handover.",
          body: "Standard migration assistance is included: export of relevant Client data and accessible paid-for deliverables, release or transfer of Client-owned domains and accounts, and practical handover information. The Client may migrate at any time. Complex migration, redesign or new infrastructure requires a separately approved scope and price. This MSA does not require payment for unnecessary hosting.",
        },
        {
          number: "10.5",
          heading: "Continuing obligations.",
          body: "Accrued payment and refund obligations, ownership and licences, confidentiality, data return and lawful retention, liability, and dispute provisions continue as applicable after termination.",
        },
      ],
    },
    {
      number: "11",
      label: "",
      title: "Resolving disagreements",
      clauses: [
        {
          number: "11.1",
          heading: "Discussion and mediation.",
          body: "The parties will first raise concerns in writing and attempt good-faith resolution through their authorised representatives. If not resolved within 14 calendar days, either party may propose independent mediation in Queensland, with costs shared unless agreed otherwise. This does not prevent urgent relief, statutory complaints, or access to a court or tribunal.",
        },
      ],
    },
    {
      number: "12",
      label: "",
      title: "General provisions",
      clauses: [
        {
          number: "12.1",
          heading: "Notices and records.",
          body: "Notices may be given through Tavelle or nominated email addresses, effective when received or made accessible with reasonable notification. Parties must keep contact details current and retain accepted agreements.",
        },
        {
          number: "12.2",
          heading: "Changes and precedence.",
          body: "Changes require mutual written agreement. An expressly identified project-specific exception in an accepted SOW or service schedule prevails over the conflicting general MSA provision; otherwise the MSA governs. The overview is explanatory, not a replacement for the operative clauses.",
        },
        {
          number: "12.3",
          heading: "Other provisions.",
          body: "Queensland and applicable Commonwealth law govern without limiting mandatory protections or lawful forums. Neither party may transfer the agreement without the other’s written consent, not unreasonably withheld. Unenforceable terms are severed only as necessary. Events beyond reasonable control may extend affected performance if promptly notified and mitigated; accrued payment obligations and statutory rights remain unaffected.",
        },
      ],
    },
  ],
  footerNote:
    "By accepting this agreement, each party confirms that it has read the agreement and has authority to enter into it. The parties agree to electronic execution through Tavelle, or another mutually agreed written method. Tavelle may preserve the accepted version, signatory identity, date and time, and audit record. Each party will be provided access to the accepted agreement.",
};
