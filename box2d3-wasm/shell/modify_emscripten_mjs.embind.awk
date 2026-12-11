#!/usr/bin/env awk -f
# Applied to every flavour: makes embind class property accessors allocation free.
#
# Emscripten's generated property getter and setter build their error label with a string
# concatenation on every access (humanName + " getter"), and the setter allocates a destructors array
# on every write, even for numbers and raw pointers, which have no destructor. Both are garbage in
# hot loops (e.g. vec.x = 1.5 costs ~50 bytes). The patch precomputes the labels and, for argument
# types without a destructor (destructorFunction === null, the same test Emscripten applies to
# value_object field writes), calls the setter without the destructors array.

BEGIN { found1 = 0; found2 = 0; found3 = 0 }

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
  print indent "if (setterArgumentType.destructorFunction === null && !setterArgumentType.argStackAlloc) {"
  print indent "  setter(setterContext, ptr, setterArgumentType.toWireType(null, v));"
  print indent "  return;"
  print indent "}"
  found3 = 1
  next
}

{ print }

END {
  missing = 0
  if (!found1) { print "embind awk patch: did not find the class property humanName" > "/dev/stderr"; missing++ }
  if (!found2) { print "embind awk patch: did not find the class property getter" > "/dev/stderr"; missing++ }
  if (!found3) { print "embind awk patch: did not find the class property setter" > "/dev/stderr"; missing++ }
  exit (missing == 0 ? 0 : 1)
}
