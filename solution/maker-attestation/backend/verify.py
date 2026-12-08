"""Live synthetic verification. Creates and closes synthetic history; never touches tenant resources.

The authenticated user must already be an administrator. This is NOT a real maker
multi-user access test. Payloads, identities and returned records go only to --evidence.
"""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sys
import uuid

from register import cli


def prepare_ui_campaign(args):
    """Create one harmless current-caller assignment without rerunning acceptance tests."""
    evidence = {"environment": args.environment, "purpose": "Single native CMR UI submission"}

    def persist():
        args.evidence.parent.mkdir(parents=True, exist_ok=True)
        args.evidence.write_text(json.dumps(evidence, indent=2), encoding="utf-8")

    def invoke(command):
        return json.loads(cli(args.environment, "/api/data/v9.2/msftcsa_Attestation",
                              {"Request": json.dumps(command, separators=(",", ":"), ensure_ascii=False)})["Response"])

    identity = invoke({"operation": "identity"})
    if not identity["canAdminister"]:
        raise RuntimeError("The actual initial caller must already be authorized to administer campaigns.")
    evidence["identity"] = identity
    header = {
        "schemaVersion": 1, "requestId": str(uuid.uuid4()), "tenantId": args.tenant,
        "title": "[SYNTHETIC UI VERIFICATION] Single current-user CMR review",
        "instructions": "Harmless synthetic assignment for one native CMR UI submission. No real resource action.",
        "capturedAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "scope": {"kind": "selected", "environmentIds": [args.source_environment.lower()]},
        "selection": "selected", "inventoryComplete": True,
    }
    created = invoke({"operation": "begin", "populationMode": "app-snapshot", "campaign": header, "expectedItems": 1})
    evidence["campaignId"] = created["campaignId"]
    persist()
    try:
        resource = {
            "id": "maker-attestation-synthetic-ui/" + header["requestId"],
            "type": "microsoft.powerapps/canvasapps", "name": "[SYNTHETIC UI] Single harmless review",
            "environmentId": args.source_environment, "environmentName": "Synthetic UI verification context",
            "ownerId": identity["objectId"],
        }
        invoke({"operation": "stage", "campaignId": created["campaignId"], "resources": [resource]})
        evidence["campaign"] = invoke({"operation": "activate", "campaignId": created["campaignId"]})
        items = invoke({"operation": "mine", "campaignId": created["campaignId"]})["items"]
        if len(items) != 1 or items[0]["ownerId"] != identity["objectId"] or items[0]["choice"] is not None:
            raise RuntimeError("The synthetic assignment is not pending and owned exclusively by the actual caller.")
        evidence["item"] = items[0]
        persist()
        print("Ready native UI campaign:", created["campaignId"], "item:", items[0]["itemId"],
              "canAdminister:", identity["canAdminister"], flush=True)
    except Exception:
        evidence["close"] = invoke({"operation": "close", "campaignId": created["campaignId"]})
        persist()
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("environment", "tenant", "auth-path", "source-environment"):
        parser.add_argument("--" + argument, required=True)
    parser.add_argument("--evidence", required=True, type=Path)
    parser.add_argument("--registration-evidence", required=True, type=Path)
    parser.add_argument("--prepare-ui-campaign", action="store_true",
                        help="Also retain a separate Active synthetic caller-owned campaign for interactive UI testing; close it afterward.")
    parser.add_argument("--prepare-ui-only", action="store_true",
                        help="Prepare one current-caller synthetic assignment without rerunning backend acceptance tests.")
    args = parser.parse_args()
    if args.prepare_ui_only:
        prepare_ui_campaign(args)
        return
    os.environ["DATAVERSE_URL"] = args.environment
    os.environ["TENANT_ID"] = args.tenant
    sys.path.insert(0, args.auth_path)
    from auth import get_client
    client = get_client("dv-data")
    evidence = {"environment": args.environment, "checks": [], "ordinaryMakerTest": False}
    campaign_id = None

    def persist():
        args.evidence.parent.mkdir(parents=True, exist_ok=True)
        args.evidence.write_text(json.dumps(evidence, indent=2), encoding="utf-8")

    def check(name, condition):
        if not condition:
            raise AssertionError(name)
        evidence["checks"].append(name)
        persist()
        print("PASS", name, flush=True)

    def invoke(command):
        response = cli(args.environment, "/api/data/v9.2/msftcsa_Attestation",
                       {"Request": json.dumps(command, separators=(",", ":"), ensure_ascii=False)})
        if not isinstance(response.get("Response"), str):
            raise RuntimeError("The Custom API did not return its string response parameter.")
        return json.loads(response["Response"])

    def reject(name, command=None, direct=None):
        try:
            if direct:
                direct()
            else:
                invoke(command)
        except Exception as error:
            # Do not mistake unrelated connectivity/validation failures for a security result.
            if "Attestation:" not in str(error):
                raise
            evidence.setdefault("rejections", {})[name] = str(error)
            check(name, True)
            return
        raise AssertionError("Unexpected successful " + name)

    who = cli(args.environment, "/api/data/v9.2/WhoAmI")
    user = client.records.retrieve("systemuser", who["UserId"])
    responsible = str(user["azureactivedirectoryobjectid"])
    evidence["actor"] = {"systemuserId": who["UserId"], "entraId": responsible}
    identity = invoke({"operation": "identity"})
    check("identity is actual authenticated caller, not browser-supplied identity",
          identity == {"userId": who["UserId"], "objectId": responsible, "displayName": user["fullname"], "canAdminister": True})
    reject("identity rejects browser caller override", {"operation": "identity", "userId": str(uuid.uuid4())})
    registration = json.loads(args.registration_evidence.read_text(encoding="utf-8"))
    for name, role in registration["roles"].items():
        privileges = cli(args.environment, "/api/data/v9.2/RetrieveRolePrivilegesRole(RoleId=" + role["id"] + ")")
        role_privileges = privileges["RolePrivileges"]
        wanted = {grant["PrivilegeId"] for grant in role["privileges"]}
        actual = {grant["PrivilegeId"] for grant in role_privileges}
        check(name + " exact privilege set", actual == wanted)
        expected_depth = "Global" if "Administrator" in name else "Basic"
        check(name + " privilege depth", all(grant["Depth"] == expected_depth for grant in role_privileges))
        evidence.setdefault("roleVerification", {})[name] = role_privileges

    request_id = str(uuid.uuid4())
    header = {
        "schemaVersion": 1, "requestId": request_id, "tenantId": args.tenant,
        "title": "[SYNTHETIC VERIFICATION] Maker Attestation backend",
        "instructions": "Synthetic backend verification only. No real resource action is performed.",
        "capturedAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "scope": {"kind": "selected", "environmentIds": [args.source_environment.lower()]},
        "selection": "selected", "inventoryComplete": True,
    }
    begin = {"operation": "begin", "populationMode": "app-snapshot", "campaign": header, "expectedItems": 2}
    evidence["begin"] = begin
    persist()
    try:
        created = invoke(begin)
        campaign_id = created["campaignId"]
        evidence["campaignId"] = campaign_id
        persist()
        check("begin and identical retry return same Preparing campaign", created == invoke(begin) and created["phase"] == "preparing")
        changed = dict(begin, expectedItems=3)
        reject("conflicting begin request reuse is rejected", changed)
        resources = [{
            "id": "maker-attestation-synthetic/" + request_id + "/" + str(index),
            "type": "microsoft.powerapps/canvasapps", "name": "[SYNTHETIC] resource " + str(index),
            "environmentId": args.source_environment, "environmentName": "Synthetic verification context",
            "ownerId": responsible,
        } for index in (1, 2)]
        stage = {"operation": "stage", "campaignId": campaign_id, "resources": resources[:1]}
        check("first staging batch records one item", invoke(stage)["stagedCount"] == 1)
        check("identical staging retry creates no duplicate", invoke(stage)["stagedCount"] == 1)
        reject("partial campaign cannot activate", {"operation": "activate", "campaignId": campaign_id})
        items = invoke({"operation": "track", "campaignId": campaign_id})["items"]
        first_id = items[0]["itemId"]
        reject("direct item update is guarded", direct=lambda: client.records.update(
            "msftcsa_attestationitem", first_id, {"msftcsa_comment": "FORGED DIRECT WRITE"}))
        reject("direct item delete is guarded", direct=lambda: client.records.delete("msftcsa_attestationitem", first_id))
        reject("direct campaign update is guarded", direct=lambda: client.records.update(
            "msftcsa_attestationcampaign", campaign_id, {"msftcsa_name": "FORGED DIRECT WRITE"}))
        reject("direct item create is guarded", direct=lambda: client.records.create(
            "msftcsa_attestationitem", {"msftcsa_name": "[SYNTHETIC] blocked create"}))
        submission = {"operation": "submit", "submission": {
            "schemaVersion": 1, "requestId": str(uuid.uuid4()), "itemId": first_id,
            "cycle": 1, "choice": "retire", "comment": "Synthetic answer only; no resource retirement.",
        }}
        reject("Preparing item cannot accept response", submission)
        check("remaining batch completes declared population", invoke(dict(stage, resources=resources[1:]))["stagedCount"] == 2)
        check("activation is idempotent", invoke({"operation": "activate", "campaignId": campaign_id}) ==
              invoke({"operation": "activate", "campaignId": campaign_id}) ==
              {"campaignId": campaign_id, "phase": "active"})
        mine = invoke({"operation": "mine", "campaignId": campaign_id})
        check("mine exposes only safe caller context", len(mine["items"]) == 2 and mine["nextPage"] is None and
              all("scopeJson" not in item and "queryText" not in item and item.get("ownerId") == responsible for item in mine["items"]))
        accepted = invoke(submission)
        check("server supplies final timestamp and decision", accepted["item"]["choice"] == "retire" and bool(accepted["item"]["submittedAt"]))
        check("exact submission retry is unchanged", invoke(submission) == accepted)
        changed_submission = {"operation": "submit", "submission": dict(submission["submission"], comment="changed")}
        reject("accepted response cannot be overwritten", changed_submission)
        reopen = {"operation": "reopen", "itemId": first_id}
        next_cycle = invoke(reopen)
        check("reopen returns next cycle idempotently", next_cycle == invoke(reopen) and next_cycle["cycle"] == 2 and next_cycle["itemId"] != first_id)
        third_cycle = invoke({"operation": "reopen", "itemId": next_cycle["itemId"]})
        check("old item retry still returns immediate successor after later reopen", invoke(reopen) == next_cycle and third_cycle["cycle"] == 3)
        tracked = invoke({"operation": "track", "campaignId": campaign_id})["items"]
        old = next(item for item in tracked if item["itemId"] == first_id)
        current = next(item for item in tracked if item["itemId"] == third_cycle["itemId"])
        check("old answer retained and new cycle cleared", old["choice"] == "retire" and not old["isCurrent"] and
              current["choice"] is None and current["submittedAt"] is None and current["comment"] == "" and current["isCurrent"])
        check("closed campaign retains accepted retry", invoke({"operation": "close", "campaignId": campaign_id})["phase"] == "closed" and
              invoke(submission)["item"]["submittedAt"] == accepted["item"]["submittedAt"])
        reject("closed pending cycle cannot respond", {"operation": "submit", "submission": dict(
            submission["submission"], requestId=str(uuid.uuid4()), itemId=third_cycle["itemId"], cycle=3)})
        evidence["finalTrack"] = invoke({"operation": "track", "campaignId": campaign_id})
        evidence["complete"] = True
    finally:
        if campaign_id:
            evidence["close"] = invoke({"operation": "close", "campaignId": campaign_id})
        persist()
    if args.prepare_ui_campaign:
        ui_header = dict(header, requestId=str(uuid.uuid4()),
                         title="[SYNTHETIC UI VERIFICATION] Maker Attestation")
        ui_campaign = invoke({"operation": "begin", "populationMode": "app-snapshot",
                              "campaign": ui_header, "expectedItems": 1})
        evidence["uiCampaignId"] = ui_campaign["campaignId"]
        persist()
        try:
            ui_resource = dict(resources[0], id="maker-attestation-synthetic-ui/" + ui_header["requestId"],
                               name="[SYNTHETIC UI] Review this harmless test assignment")
            invoke({"operation": "stage", "campaignId": ui_campaign["campaignId"], "resources": [ui_resource]})
            evidence["uiCampaign"] = invoke({"operation": "activate", "campaignId": ui_campaign["campaignId"]})
            evidence["uiItems"] = invoke({"operation": "track", "campaignId": ui_campaign["campaignId"]})
            persist()
            print("Active caller-owned synthetic UI campaign:", ui_campaign["campaignId"], flush=True)
        except Exception:
            evidence["uiClose"] = invoke({"operation": "close", "campaignId": ui_campaign["campaignId"]})
            persist()
            raise
    print("Synthetic history retained and closed; no ordinary-maker multi-user claim. Evidence:", args.evidence)


if __name__ == "__main__":
    main()
