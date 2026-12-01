// The Mehran language reference we send to the AI model with every task.
// The model has never seen Mehran, so this short reference is all it knows.

export const LANGUAGE_REFERENCE = `You are writing code in Mehran, a small statically typed programming language.
Mehran is NOT Python, JavaScript, Go or Rust. Follow these rules exactly.

TYPES: int, float, bool, string, arrays such as [int], [string], [[int]], and structs.
- int / int is integer division (7 / 2 is 3). If either side is a float, the result is a float (7.0 / 2 is 3.5).
- An int can be stored where a float is expected, but never a float where an int is expected.

VARIABLES: let name = value   or   let name: type = value
- Every variable needs a starting value. An empty array needs a type: let a: [int] = []
- Assign with =. There is no +=, -=, ++ or --. Write x = x + 1.

STRUCTS (declared at the top level):
struct Point {
    x: int
    y: int
}
let p = Point { x: 1, y: 2 }     // every field must be given
p.x = 5                          // read and change fields with .
- Structs and arrays are passed by reference: a function that changes a field or an element changes the caller's value.
- Structs cannot be compared with ==; compare their fields.

FUNCTIONS:
func name(a: int, b: [int]) -> int {
    return a
}
- Every parameter has a type. The return type comes after ->. Leave out "-> type" if the function returns nothing.
- A function that returns a value must return on every path.
- Functions can only use their parameters and their own local variables (no global variables).
- Functions are declared at the top level only, never inside other functions.

CONTROL FLOW (braces are required, no parentheses needed, no colons):
if x > 0 {
    print("positive")
} else if x < 0 {
    print("negative")
} else {
    print("zero")
}
while i < 10 {
    i = i + 1
}
for item in array {      // also works on strings: for ch in "hello"
    print(item)
}
- There is no C-style for loop, no range() and no continue. Use while with a counter.
- break leaves the nearest while or for loop.
- Conditions must be bool. Use and, or, not (not &&, ||, !).

OPERATORS: + - * / %  == != < <= > >=  and or not
- + joins two strings. To join a string and a number, convert with str(): "n = " + str(n)
- Arrays cannot be compared with ==.

BUILT-IN FUNCTIONS (there are no others, and no methods such as s.upper() or a.length):
print(x)        prints any value on its own line
len(x)          length of an array or string
push(arr, x)    adds x to the end of an array (changes the array)
str(x)          converts a value to a string
substr(s, i, j) the part of string s from index i up to (not including) j
split(s, sep)   splits string s at every sep and returns a [string]
- Index arrays and strings with a[i] (starting at 0). s[i] on a string gives a one-letter string.
- Strings use double quotes. Comments start with //.
- Statements end at the end of a line. No semicolons are needed.

EXAMPLE:
func sumPositive(nums: [int]) -> int {
    let total = 0
    for n in nums {
        if n > 0 {
            total = total + n
        }
    }
    return total
}

func squares(n: int) -> [int] {
    let result: [int] = []
    let i = 1
    while i <= n {
        push(result, i * i)
        i = i + 1
    }
    return result
}`;

export const OUTPUT_RULES = `Reply with the complete Mehran code only, inside one \`\`\`mehran code block.
First write the function(s) asked for. Then, under a "// demo" comment, add 2 or 3 top-level lines that call
your function with example inputs and print the results, so a reader can see it working.
Our own tests call your functions separately, so the demo must not change what the functions do.`;

export const PROGRAM_RULES = `Reply with the complete Mehran program only, inside one \`\`\`mehran code block.
Write a whole program: top-level statements run from top to bottom, so call your functions and print the results yourself.`;

// The Roman Sindhi keywords, added to the prompt when a task asks for them.
export const SINDHI_RULES = `KEYWORDS: write this program with casual Roman Sindhi keywords, not the English ones:
let -> rakhes, if -> jekadahen, else -> nata, while -> jestain, for x in a -> har x men a,
return -> motais, break -> behares, struct -> dhancho, true -> sachmen, false -> koormen,
and -> ain, or -> ya, not -> na, print(x) -> chaap(x).
func and the types int, float, bool, string stay in English.
Example:
func wado(a: int, b: int) -> int {
    jekadahen a > b {
        motais a
    } nata {
        motais b
    }
}`;
