using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Xrm.Sdk;

namespace MakerAttestation
{
    internal static class Contract
    {
        internal static readonly string[] Types = {
            "microsoft.powerapps/canvasapps", "microsoft.powerapps/modeldrivenapps", "microsoft.powerapps/codeapps",
            "microsoft.powerapps/apps", "microsoft.powerautomate/cloudflows", "microsoft.powerautomate/agentflows",
            "microsoft.powerautomate/m365agentflows", "microsoft.copilotstudio/agents", "microsoft.powerpages/sites"
        };
        internal static InvalidPluginExecutionException Error(string reason) { return new InvalidPluginExecutionException("Attestation: " + reason); }
        internal static Dictionary<string, object> Map(params object[] pairs)
        {
            var result = new Dictionary<string, object>();
            for (int i = 0; i < pairs.Length; i += 2) result.Add((string)pairs[i], pairs[i + 1]);
            return result;
        }
        internal static Dictionary<string, object> Object(object value, params string[] fields)
        {
            var result = value as Dictionary<string, object>;
            if (result == null || result.Keys.Except(fields).Any()) throw Error("Invalid object or unsupported field.");
            return result;
        }
        internal static object Get(Dictionary<string, object> map, string name)
        {
            object value;
            if (!map.TryGetValue(name, out value)) throw Error("Missing " + name + ".");
            return value;
        }
        internal static string Text(object value, int max, bool empty = false)
        {
            var text = value as string;
            if (text == null || (!empty && text.Trim().Length == 0) || text.Trim().Length > max) throw Error("Invalid text.");
            return text.Trim();
        }
        internal static string GuidText(object value)
        {
            var text = Text(value, 38).Trim('{', '}').ToLowerInvariant();
            if (!Regex.IsMatch(text, @"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")) throw Error("Invalid GUID.");
            return text;
        }
        internal static string Environment(object value)
        {
            var text = Text(value, 50).Trim('{', '}').ToLowerInvariant();
            GuidText(text.StartsWith("default-") ? text.Substring(8) : text);
            return text;
        }
        internal static int Integer(object value, int min, int max)
        {
            if (!(value is decimal) || (decimal)value < min || (decimal)value > max || decimal.Truncate((decimal)value) != (decimal)value)
                throw Error("Invalid integer.");
            return (int)(decimal)value;
        }
        internal static void Version(Dictionary<string, object> map)
        {
            if (Integer(Get(map, "schemaVersion"), 1, 1) != 1) throw Error("Unsupported version.");
        }
        internal static Dictionary<string, object> Scope(object value)
        {
            var map = Object(value, "kind", "environmentIds");
            string kind = Text(Get(map, "kind"), 20);
            if (kind == "all" && map.Count == 1) return Map("kind", "all");
            var ids = map.ContainsKey("environmentIds") ? map["environmentIds"] as List<object> : null;
            if (kind != "selected" || ids == null || ids.Count == 0) throw Error("Invalid explicit scope.");
            var result = Map("kind", kind, "environmentIds", ids.Select(Environment).Distinct().OrderBy(x => x, StringComparer.Ordinal).ToArray());
            if (Json.Stringify(result).Length > 20000) throw Error("Scope exceeds storage.");
            return result;
        }
        internal static Dictionary<string, object> Query(object value)
        {
            var map = Object(value, "schemaVersion", "provider", "authoredDefinitionJson", "boundClausesJson", "initialOptions", "kql");
            Version(map);
            if (Text(Get(map, "provider"), 100) != "power-platform-query-resources") throw Error("Unsupported provider.");
            var authored = Get(map, "authoredDefinitionJson") as string;
            var bound = Get(map, "boundClausesJson") as string;
            if (authored == null || bound == null || authored.Length > 1048576 || bound.Length > 1048576 ||
                !(Json.Parse(authored) is Dictionary<string, object>)) throw Error("Invalid authored query.");
            var clauses = Json.Parse(bound) as List<object>;
            if (clauses == null || clauses.Count == 0 || clauses.Any(x => !(x is Dictionary<string, object>) ||
                !((Dictionary<string, object>)x).ContainsKey("$type") || string.IsNullOrWhiteSpace(((Dictionary<string, object>)x)["$type"] as string)))
                throw Error("Invalid query clauses.");
            var options = Object(Get(map, "initialOptions"), "Top", "Skip", "SkipToken");
            int top = Integer(Get(options, "Top"), 1, 500);
            Integer(Get(options, "Skip"), 0, 0);
            if (!Equals(Get(options, "SkipToken"), "")) throw Error("Archive initial options only.");
            var kql = Get(map, "kql") as string;
            if (string.IsNullOrWhiteSpace(kql) || kql.Length > 100000) throw Error("Invalid query text.");
            var result = Map("schemaVersion", 1, "provider", "power-platform-query-resources", "authoredDefinitionJson", authored,
                "boundClausesJson", bound, "initialOptions", Map("Top", top, "Skip", 0, "SkipToken", ""), "kql", kql);
            if (Json.Stringify(result).Length > 1048576) throw Error("Query exceeds storage.");
            return result;
        }
        internal static Dictionary<string, object> Header(object value, bool query)
        {
            var map = query
                ? Object(value, "schemaVersion", "populationMode", "requestId", "tenantId", "title", "instructions", "scope", "query")
                : Object(value, "schemaVersion", "requestId", "tenantId", "title", "instructions", "scope", "query", "capturedAt", "selection", "inventoryComplete");
            Version(map);
            var result = Map("schemaVersion", 1, "requestId", GuidText(Get(map, "requestId")), "tenantId", GuidText(Get(map, "tenantId")),
                "title", Text(Get(map, "title"), 200), "instructions", Text(Get(map, "instructions"), 20000, true), "scope", Scope(Get(map, "scope")));
            if (query)
            {
                if (!Equals(Get(map, "populationMode"), "query-request")) throw Error("Invalid population mode.");
                result.Add("populationMode", "query-request");
            }
            else
            {
                if (!Equals(Get(map, "inventoryComplete"), true)) throw Error("Complete inventory required.");
                var selection = Text(Get(map, "selection"), 20);
                if (selection != "selected" && selection != "all-matching") throw Error("Invalid selection.");
                string captured = Text(Get(map, "capturedAt"), 30);
                DateTime date;
                if (!DateTime.TryParseExact(captured, "yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture,
                    DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out date)) throw Error("Canonical UTC capture timestamp required.");
                result.Add("capturedAt", captured);
                result.Add("selection", selection);
                result.Add("inventoryComplete", true);
            }
            if (query || map.ContainsKey("query")) result.Add("query", Query(Get(map, "query")));
            return result;
        }
        internal static Dictionary<string, object> Resource(object value)
        {
            var map = Object(value, "id", "type", "name", "environmentId", "environmentName", "ownerId");
            string type = Text(Get(map, "type"), 100).ToLowerInvariant();
            if (!Types.Contains(type)) throw Error("Unsupported resource type.");
            return Map("id", Text(Get(map, "id"), 2000), "type", type, "name", Text(Get(map, "name"), 400),
                "environmentId", Environment(Get(map, "environmentId")), "environmentName", Text(Get(map, "environmentName"), 200),
                "ownerId", GuidText(Get(map, "ownerId")));
        }
        internal static string Assignment(string tenant, Dictionary<string, object> resource)
        {
            string canonical = Json.Stringify(new object[] { tenant, resource["environmentId"], resource["type"], ((string)resource["id"]).ToLowerInvariant() });
            using (var hash = SHA256.Create()) return string.Concat(hash.ComputeHash(Encoding.UTF8.GetBytes(canonical)).Select(b => b.ToString("x2")));
        }
    }
}
