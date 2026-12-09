#!/usr/bin/env awk -f
# -v template=<file>: replaces the MainModuleFactory declaration with the file's content.
# -v docs=<file> (optional): documentation comments to insert before member declarations, see
# build/Box2D.docs.template.txt for the format.

# Flag to track if we made the replacement
BEGIN {
  found = 0
  if (docs != "") {
    key_count = 0
    while ((getline line < docs) > 0) {
      if (line ~ /^#/) continue
      if (line ~ /^@ /) {
        key_count = split(substr(line, 3), keys, /[ \t]+/)
        continue
      }
      for (k = 1; k <= key_count; k++) {
        doc[keys[k]] = doc[keys[k]] "  " line "\n"
      }
    }
    close(docs)
  }
}

# Track the interface we are in, for "Type.member" documentation keys.
/^(export )?interface [A-Za-z0-9_]+/ {
  current_interface = $0
  sub(/^(export )?interface /, "", current_interface)
  sub(/[^A-Za-z0-9_].*$/, "", current_interface)
}

# Look for the target line and replace it
/^export default function MainModuleFactory/ {
  found = 1
  while ((getline line < template) > 0) {
    print line
  }
  close(template)
  next
}

# Insert documentation before documented members.
docs != "" && /^  [A-Za-z0-9_]+[(:]/ {
  member = $0
  sub(/^  /, "", member)
  sub(/[(:].*$/, "", member)
  if (member in doc) {
    printf "%s", doc[member]
  } else {
    for (key in doc) {
      dot = index(key, ".")
      if (dot > 0 && substr(key, dot + 1) == member && index(current_interface, substr(key, 1, dot - 1)) > 0) {
        printf "%s", doc[key]
        break
      }
    }
  }
}

# Print all other lines unchanged
{ print }

# Set exit code if no replacement was made
END { exit !found }
