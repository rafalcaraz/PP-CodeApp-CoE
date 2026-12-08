"""Register an already-built signed assembly using managed SDK/auth and CLI actions.

No user role assignments, table rows, flows, connection bindings or keys are created.
Back up the target solution before running; export/unpack it afterward.
"""
import argparse
import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


def cli(environment, path, body=None, method=None, solution=None):
    from auth import get_cli_context

    launcher = shutil.which("dataverse")
    if not launcher:
        raise RuntimeError("The first-party Dataverse CLI must be installed and on PATH.")
    entry = Path(launcher).parent / "node_modules" / "@microsoft" / "dataverse" / "bin" / "dataverse.js"
    # Bypass cmd.exe wrappers so JSON/filters are passed as literal arguments.
    prefix = [shutil.which("node"), str(entry)] if os.name == "nt" and entry.exists() else [launcher]
    command = prefix + ["api", "request", "--target", "dataverse",
               "--environment", environment, "--path", path,
               "--context", get_cli_context("dv-solution")]
    if method:
        command += ["--method", method]
    if body is not None:
        command += ["--body", json.dumps(body)]
    if solution:
        command += ["--header", "MSCRM.SolutionUniqueName:" + solution]
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError("Dataverse CLI failed: " + result.stderr + result.stdout)
    return json.loads(result.stdout) if result.stdout.strip() else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment", required=True)
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--auth-path", required=True)
    parser.add_argument("--assembly", required=True, type=Path)
    parser.add_argument("--evidence", required=True, type=Path)
    parser.add_argument("--update-assembly-only", action="store_true")
    args = parser.parse_args()
    os.environ["DATAVERSE_URL"] = args.environment
    os.environ["TENANT_ID"] = args.tenant
    sys.path.insert(0, args.auth_path)
    from auth import get_client

    client = get_client("dv-solution")
    solution = "MakerAttestation"
    evidence = json.loads(args.evidence.read_text(encoding="utf-8")) if args.update_assembly_only else {
        "environment": args.environment, "components": {}, "guards": [], "roles": {}}
    if evidence["environment"].rstrip("/") != args.environment.rstrip("/"):
        raise RuntimeError("Evidence belongs to another environment.")
    components = evidence["components"]

    def persist():
        args.evidence.parent.mkdir(parents=True, exist_ok=True)
        args.evidence.write_text(json.dumps(evidence, indent=2), encoding="utf-8")

    def find(table, filter_text):
        return list(client.records.list(table, filter=filter_text, top=2))

    def add(component_id, kind):
        if (kind, component_id) in known_members:
            return
        cli(args.environment, "/api/data/v9.2/AddSolutionComponent", {
            "ComponentId": component_id, "ComponentType": kind,
            "SolutionUniqueName": solution, "AddRequiredComponents": False,
            "DoNotIncludeSubcomponents": False,
        })
        known_members.add((kind, component_id))

    def ensure(table, filter_text, payload, kind=None):
        rows = find(table, filter_text)
        if len(rows) > 1:
            raise RuntimeError("Ambiguous existing " + table)
        if rows:
            record_id = rows[0][table + "id"]
            def same(key, value):
                if key.endswith("@odata.bind"):
                    lookup = "_" + key.split("@", 1)[0].replace("eventhandler_plugintype", "eventhandler").lower() + "_value"
                    return rows[0].get(lookup) == value.split("(", 1)[1].rstrip(")")
                return rows[0].get(key) == value
            if not all(same(key, value) for key, value in payload.items()):
                client.records.update(table, record_id, payload)
        else:
            record_id = str(client.records.create(table, payload))
        if kind is not None:
            add(record_id, kind)
        print("Verified", table, record_id, flush=True)
        return record_id

    solutions = find("solution", "uniquename eq 'MakerAttestation'")
    if len(solutions) != 1 or solutions[0]["ismanaged"]:
        raise RuntimeError("The approved unmanaged MakerAttestation solution is required.")
    sol_id = solutions[0]["solutionid"]
    known_members = {
        (row["componenttype"], row["objectid"])
        for row in client.records.list("solutioncomponent", filter="_solutionid_value eq " + sol_id,
                                       select=["componenttype", "objectid"])
    }
    publisher = client.records.retrieve("publisher", solutions[0]["_publisherid_value"])
    if publisher["uniquename"] != "MicrosoftCSA" or publisher["customizationprefix"] != "msftcsa":
        raise RuntimeError("Publisher mismatch.")
    metadata_client = get_client("dv-metadata")
    existing_columns = metadata_client.tables.list_columns("msftcsa_attestationcampaign", select=["LogicalName"])
    if not any(column["LogicalName"] == "msftcsa_capturediso" for column in existing_columns):
        metadata_client.tables.add_columns("msftcsa_attestationcampaign", {
            "msftcsa_CapturedIso": {
                "type": "string", "max_length": 24, "display_name": "Exact inventory captured timestamp",
            },
        })
        print("Created msftcsa_capturediso (24-character exact UTC timestamp).", flush=True)
    item_columns = metadata_client.tables.list_columns("msftcsa_attestationitem", select=["LogicalName"])
    existing_item_columns = {column["LogicalName"] for column in item_columns}
    for schema_name, spec in {
        "msftcsa_CampaignTitle": {"type": "string", "max_length": 200, "display_name": "Campaign title"},
        "msftcsa_CampaignInstructions": {"type": "memo", "max_length": 20000, "display_name": "Campaign instructions"},
        "msftcsa_CampaignPhase": {"type": "int", "min_value": 937670000, "max_value": 937670003,
                                  "display_name": "Campaign phase"},
    }.items():
        if schema_name.lower() not in existing_item_columns:
            metadata_client.tables.add_columns("msftcsa_attestationitem", {schema_name: spec})
            print("Created", schema_name.lower(), flush=True)
    for table in ("msftcsa_attestationcampaign", "msftcsa_attestationitem"):
        metadata = cli(args.environment, "/api/data/v9.2/EntityDefinitions(LogicalName='" + table +
                       "')?$select=MetadataId,IsOptimisticConcurrencyEnabled")
        if not metadata["IsOptimisticConcurrencyEnabled"]:
            raise RuntimeError("Enable optimistic concurrency on " + table + " before registering.")
    evidence["optimisticConcurrency"] = True
    persist()

    components["assembly"] = ensure("pluginassembly", "name eq 'MakerAttestation.Backend'", {
        "name": "MakerAttestation.Backend", "version": "1.0.0.0",
        "culture": "neutral", "isolationmode": 2, "sourcetype": 0,
        "content": base64.b64encode(args.assembly.read_bytes()).decode("ascii"),
        "description": "Two-table Maker Attestation validation for ordinary Dataverse record writes.",
    }, 91)
    if args.update_assembly_only:
        persist()
        print("Updated signed plugin assembly; existing guards/API/roles unchanged.")
        return
    for short in ("WriteGuard",):
        typename = "MakerAttestation." + short
        components[short] = ensure("plugintype", "typename eq '" + typename + "'", {
            "typename": typename, "name": typename, "friendlyname": typename,
            "pluginassemblyid@odata.bind": "/pluginassemblies(" + components["assembly"] + ")",
        })
    persist()

    # Standard-table bulk requests dispatch their individual Create/Update pipeline.
    # Additional table-scoped messages are guarded wherever Dataverse exposes a filter.
    required = ("Create", "Update", "Delete", "Assign", "SetState")
    optional = ("SetStateDynamicEntity", "Upsert", "CreateMultiple", "UpdateMultiple",
                "UpsertMultiple", "GrantAccess", "ModifyAccess", "RevokeAccess")
    for table in ("msftcsa_attestationcampaign", "msftcsa_attestationitem"):
        for message in required + optional:
            messages = find("sdkmessage", "name eq '" + message + "'")
            if not messages:
                if message in required:
                    raise RuntimeError("Missing required SDK message " + message)
                continue
            msg_id = messages[0]["sdkmessageid"]
            filters = find("sdkmessagefilter", "_sdkmessageid_value eq " + msg_id +
                           " and primaryobjecttypecode eq '" + table + "'")
            if not filters:
                if message in required:
                    raise RuntimeError("Missing required message filter " + table + "/" + message)
                continue
            name = "MakerAttestation.Guard:" + table + ":" + message
            step_id = ensure("sdkmessageprocessingstep", "name eq '" + name + "'", {
                "name": name, "stage": 20, "mode": 0, "rank": 1,
                "supporteddeployment": 0,
                "sdkmessageid@odata.bind": "/sdkmessages(" + msg_id + ")",
                "sdkmessagefilterid@odata.bind": "/sdkmessagefilters(" + filters[0]["sdkmessagefilterid"] + ")",
                "eventhandler_plugintype@odata.bind": "/plugintypes(" + components["WriteGuard"] + ")",
            }, 92)
            evidence["guards"].append({"table": table, "message": message, "id": step_id})
            persist()

    # Role metadata is managed with the first-party CLI, not an auth/token implementation.
    # No principal receives either role automatically.
    units = find("businessunit", "_parentbusinessunitid_value eq null")
    if len(units) != 1:
        raise RuntimeError("Expected one root business unit.")
    unit_id = units[0]["businessunitid"]
    for role_name, admin in (("Maker Attestation Administrator", True), ("Maker Attestation Maker", False)):
        rows = find("role", "name eq '" + role_name + "' and _businessunitid_value eq " + unit_id)
        if rows:
            role_id = rows[0]["roleid"]
        else:
            created = cli(args.environment, "/api/data/v9.2/roles", {
                "name": role_name, "businessunitid@odata.bind": "/businessunits(" + unit_id + ")",
            }, solution=solution)
            # A create may return no body; resolve the resulting identity authoritatively.
            rows = find("role", "name eq '" + role_name + "' and _businessunitid_value eq " + unit_id)
            if len(rows) != 1:
                raise RuntimeError("Could not verify newly created role.")
            role_id = rows[0]["roleid"]
        grants = []
        for table in ("msftcsa_attestationcampaign", "msftcsa_attestationitem"):
            actions = ("Create", "Read", "Write", "Delete", "Append", "AppendTo", "Assign", "Share") if admin else (
                ("Read", "Write") if table.endswith("item") else ())
            for action in actions:
                privilege = find("privilege", "name eq 'prv" + action + table + "'")
                if len(privilege) != 1:
                    raise RuntimeError("Missing privilege " + action + table)
                grants.append({"PrivilegeId": privilege[0]["privilegeid"],
                               "Depth": "Global" if admin else "Basic", "BusinessUnitId": unit_id})
        cli(args.environment, "/api/data/v9.2/roles(" + role_id + ")/Microsoft.Dynamics.CRM.ReplacePrivilegesRole",
            {"Privileges": grants})
        actual = cli(args.environment, "/api/data/v9.2/RetrieveRolePrivilegesRole(RoleId=" + role_id + ")")["RolePrivileges"]
        wanted = {grant["PrivilegeId"] for grant in grants}
        # Some environments seed unrelated SharePoint privileges even on empty roles.
        # Remove those explicitly instead of silently distributing extra permissions.
        for privilege in actual:
            if privilege["PrivilegeId"] not in wanted:
                cli(args.environment, "/api/data/v9.2/roles(" + role_id + ")/Microsoft.Dynamics.CRM.RemovePrivilegeRole",
                    {"Privilege": {"@odata.type": "Microsoft.Dynamics.CRM.privilege", "privilegeid": privilege["PrivilegeId"]}})
        actual = cli(args.environment, "/api/data/v9.2/RetrieveRolePrivilegesRole(RoleId=" + role_id + ")")["RolePrivileges"]
        if {grant["PrivilegeId"] for grant in actual} != wanted:
            raise RuntimeError("The role retains unexpected privileges: " + role_name)
        add(role_id, 20)
        evidence["roles"][role_name] = {"id": role_id, "privileges": grants, "assignedToUsers": False}
        persist()

    membership = list(client.records.list("solutioncomponent", filter="_solutionid_value eq " + sol_id,
                                          select=["componenttype", "objectid"]))
    evidence["membership"] = [dict(row) for row in membership]
    for key, kind in (("assembly", 91),):
        if not any(row["componenttype"] == kind and row["objectid"] == components[key] for row in membership):
            raise RuntimeError("Solution membership missing for " + key)
    cli(args.environment, "/api/data/v9.2/PublishXml",
        {"ParameterXml": "<importexportxml><entities><entity>msftcsa_attestationcampaign</entity>"
                         "<entity>msftcsa_attestationitem</entity></entities></importexportxml>"})
    parents = {}
    migrated = 0
    for row in client.records.list("msftcsa_attestationitem", select=[
        "msftcsa_attestationitemid", "_msftcsa_campaign_value", "msftcsa_campaigntitle",
        "msftcsa_campaigninstructions", "msftcsa_campaignphase",
    ]):
        parent_id = row["_msftcsa_campaign_value"]
        if parent_id not in parents:
            parents[parent_id] = client.records.retrieve("msftcsa_attestationcampaign", parent_id)
        parent = parents[parent_id]
        context = {
            "msftcsa_campaigntitle": parent["msftcsa_name"],
            "msftcsa_campaigninstructions": parent.get("msftcsa_instructions") or "",
            "msftcsa_campaignphase": parent["msftcsa_phase"],
        }
        if any(row.get(key) != value for key, value in context.items()):
            client.records.update("msftcsa_attestationitem", row["msftcsa_attestationitemid"], context)
            migrated += 1
    evidence["safeItemContextBackfilled"] = migrated
    evidence["registered"] = True
    persist()
    print("Registered normal table validation and maker Read/Write role; no user role assignments. Evidence:", args.evidence)


if __name__ == "__main__":
    main()
