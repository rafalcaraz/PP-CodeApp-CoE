using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Xml;

namespace MakerAttestation
{
    // Framework-only JSON keeps the sandbox assembly free of private dependencies.
    internal static class Json
    {
        internal static object Parse(string text)
        {
            var quotas = new XmlDictionaryReaderQuotas {
                MaxDepth = 64, MaxStringContentLength = 2300000, MaxArrayLength = 2300000,
                MaxBytesPerRead = 4096, MaxNameTableCharCount = 16384
            };
            using (var reader = JsonReaderWriterFactory.CreateJsonReader(Encoding.UTF8.GetBytes(text), quotas))
            {
                var doc = new XmlDocument();
                doc.Load(reader);
                return Read(doc.DocumentElement);
            }
        }

        static object Read(XmlElement element)
        {
            switch (element.GetAttribute("type"))
            {
                case "null": return null;
                case "boolean": return element.InnerText == "true";
                case "number": return decimal.Parse(element.InnerText, CultureInfo.InvariantCulture);
                case "array":
                    var list = new List<object>();
                    foreach (XmlElement child in element.ChildNodes) list.Add(Read(child));
                    return list;
                case "object":
                    var map = new Dictionary<string, object>();
                    foreach (XmlElement child in element.ChildNodes)
                    {
                        var key = child.LocalName == "item" && child.HasAttribute("item") ? child.GetAttribute("item") : child.LocalName;
                        if (map.ContainsKey(key)) throw new InvalidDataException("Duplicate JSON field.");
                        map.Add(key, Read(child));
                    }
                    return map;
                default: return element.InnerText;
            }
        }

        internal static string Stringify(object value)
        {
            if (value == null) return "null";
            var str = value as string;
            if (str != null)
            {
                var output = new StringBuilder("\"");
                for (int index = 0; index < str.Length; index++)
                {
                    char c = str[index];
                    switch (c)
                    {
                        case '"': output.Append("\\\""); break;
                        case '\\': output.Append("\\\\"); break;
                        case '\b': output.Append("\\b"); break;
                        case '\f': output.Append("\\f"); break;
                        case '\n': output.Append("\\n"); break;
                        case '\r': output.Append("\\r"); break;
                        case '\t': output.Append("\\t"); break;
                        default:
                            bool unpaired = char.IsHighSurrogate(c) ? index + 1 == str.Length || !char.IsLowSurrogate(str[index + 1]) :
                                char.IsLowSurrogate(c) && (index == 0 || !char.IsHighSurrogate(str[index - 1]));
                            if (c < 32 || unpaired) output.Append("\\u" + ((int)c).ToString("x4"));
                            else output.Append(c);
                            break;
                    }
                }
                return output.Append('"').ToString();
            }
            if (value is bool) return (bool)value ? "true" : "false";
            var dict = value as IDictionary<string, object>;
            var parts = new List<string>();
            if (dict != null)
            {
                foreach (var pair in dict) parts.Add(Stringify(pair.Key) + ":" + Stringify(pair.Value));
                return "{" + string.Join(",", parts) + "}";
            }
            var enumerable = value as IEnumerable;
            if (enumerable != null)
            {
                foreach (object child in enumerable) parts.Add(Stringify(child));
                return "[" + string.Join(",", parts) + "]";
            }
            return Convert.ToString(value, CultureInfo.InvariantCulture);
        }
    }
}
