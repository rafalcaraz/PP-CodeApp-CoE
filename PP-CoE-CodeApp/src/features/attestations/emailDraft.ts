import {
  formatCampaignTargetDate,
  type AttestationCampaignView, type AttestationItemView, type CampaignNotificationRecipient,
} from "@ppcoe/attestation-contract";
import { renderAttestationEmailResources } from "@ppcoe/attestation-contract/outreach";
import { attestationCampaignLink } from "../../shared/attestation/links";
import { escapeEmailHtml as escape } from "../../shared/email-content";
import { friendlyResourceType } from "../../data/inventory";

type MakerCampaign = Pick<AttestationCampaignView, "campaignId" | "title" | "instructions" | "targetDate">;

export function buildAttestationEmailDraft(
  campaign: MakerCampaign, recipient: CampaignNotificationRecipient, items: AttestationItemView[], appUrl: string,
) {
  if (!items.length || items.some((item) => item.campaignId !== campaign.campaignId || !item.isCurrent ||
    item.ownerId?.toLowerCase() !== recipient.objectId.toLowerCase())) {
    throw new Error("The draft requires current assignments for this campaign and maker only. Reload the draft.");
  }
  const makerLink = appUrl.trim() ? attestationCampaignLink(appUrl, campaign.campaignId) : null;
  const { resources, html: resourceHtml, plain: resourcePlain } = renderAttestationEmailResources(items, friendlyResourceType);
  const greeting = `Hello ${recipient.displayName},`;
  const introduction = `Please review your ${items.length} assigned resource${items.length === 1 ? "" : "s"} for ${campaign.title}.`;
  const target = `Target date: ${formatCampaignTargetDate(campaign.targetDate)}. This is guidance, not a response cutoff.`;
  const review = makerLink ? `Review and attest: ${makerLink}` :
    "Review link not configured. Contact the campaign administrator for your CMR review link.";
  const note = "Resource links open the current maker portal, not a historical snapshot. Access depends on your resource permissions. Opening a resource does not record an attestation.";
  const plain = [greeting, introduction, campaign.instructions, target, ...resourcePlain, review, note].filter(Boolean).join("\n\n");
  const paragraph = (value: string) => `<p>${escape(value).replace(/\r?\n/g, "<br>")}</p>`;
  const html = [paragraph(greeting), paragraph(introduction), campaign.instructions ? paragraph(campaign.instructions) : "",
    paragraph(target),
    resourceHtml,
    makerLink ? `<p><a href="${escape(makerLink)}">Review and attest</a></p>` : paragraph(review), paragraph(note)].filter(Boolean).join("\n");
  return { subject: `Resource attestation: ${campaign.title}`, greeting, introduction, target, note, plain, html, makerLink, resources };
}
