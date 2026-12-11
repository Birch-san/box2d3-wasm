#!/usr/bin/env awk -f
# Applied to every flavour: makes embind class property accessors allocation free.
#
# Emscripten's generated property getter and setter build their error label with a string
# concatenation on every access (humanName + " getter"), and the setter allocates a destructors array
# on every write, even for numbers and raw pointers, which have no destructor. Both are garbage in
# hot loops (e.g. vec.x = 1.5 costs ~50 bytes). The patch precomputes the labels and, for argument
# types without a destructor, calls the setter without the destructors array.
#
# "Without a destructor" is the same test Emscripten applies to value_object field writes, copied
# from the generated _embind_finalize_value_object (which precedes the class property code): it was
# `destructorFunction === null` up to Emscripten 6, and is `!usesDestructor` from 7 (which dropped
# destructorFunction, so the old test silently never took the fast path).

BEGIN { found0 = 0; found1 = 0; found2 = 0; found3 = 0; trivialTest = "" }

!found0 && match($0, /if \(.*setterArgumentType\..* && !setterArgumentType\.argStackAlloc\) \{$/) {
  trivialTest = substr($0, RSTART + 4, RLENGTH - 4 - 3)
  found0 = 1
}

!found1 && index($0, "var humanName = `${classType.name}.${fieldName}`;") > 0 {
  print
  match($0, /^[ ]*/)
  indent = substr($0, 1, RLENGTH)
  print indent "var humanGetterName = humanName + \" getter\", humanSetterName = humanName + \" setter\";"
  found1 = 1
  next
}

!found2 && index($0, "var ptr = validateThis(this, classType, humanName + \" getter\");") > 0 {
  sub(/humanName \+ " getter"/, "humanGetterName")
  print
  found2 = 1
  next
}

!found3 && index($0, "var ptr = validateThis(this, classType, humanName + \" setter\");") > 0 {
  sub(/humanName \+ " setter"/, "humanSetterName")
  print
  match($0, /^[ ]*/)
  indent = substr($0, 1, RLENGTH)
  if (!found0) { print "embind awk patch: did not find the value_object field write test before the class property setter" > "/dev/stderr"; exit 1 }
  print indent "if (" trivialTest ") {"
  print indent "  setter(setterContext, ptr, setterArgumentType.toWireType(null, v));"
  print indent "  return;"
  print indent "}"
  found3 = 1
  next
}

{ print }

END {
  missing = 0
  if (!found0) { print "embind awk patch: did not find the value_object field write test" > "/dev/stderr"; missing++ }
  if (!found1) { print "embind awk patch: did not find the class property humanName" > "/dev/stderr"; missing++ }
  if (!found2) { print "embind awk patch: did not find the class property getter" > "/dev/stderr"; missing++ }
  if (!found3) { print "embind awk patch: did not find the class property setter" > "/dev/stderr"; missing++ }
  exit (missing == 0 ? 0 : 1)
}
