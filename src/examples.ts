// Sample Mehran programs: shown in the editor's sample menu and used as test cases.

export interface Example { name: string; code: string; expected?: string[] }

export const EXAMPLES: Example[] = [
  {
    name: "Fibonacci (recursion)",
    code: `// Recursive Fibonacci
func fib(n: int) -> int {
    if n <= 1 { return n }
    return fib(n - 1) + fib(n - 2)
}

let nums: [int] = [1, 2, 3, 4, 5, 10]
for x in nums {
    print(fib(x))
}
`,
    expected: ["1", "1", "2", "3", "5", "55"],
  },
  {
    name: "Largest in an array",
    code: `func maxOf(arr: [int]) -> int {
    let best = arr[0]
    for x in arr {
        if x > best {
            best = x
        }
    }
    return best
}

print(maxOf([3, 9, 2, 7]))
`,
    expected: ["9"],
  },
  {
    name: "Prime numbers up to 30",
    code: `func isPrime(n: int) -> bool {
    if n < 2 { return false }
    let i = 2
    while i * i <= n {
        if n % i == 0 { return false }
        i = i + 1
    }
    return true
}

let primes: [int] = []
let k = 2
while k <= 30 {
    if isPrime(k) { push(primes, k) }
    k = k + 1
}
print(primes)
print("found " + str(len(primes)) + " primes")
`,
    expected: ["[2, 3, 5, 7, 11, 13, 17, 19, 23, 29]", "found 10 primes"],
  },
  {
    name: "Bubble sort",
    code: `func sort(a: [int]) {
    let n = len(a)
    let i = 0
    while i < n {
        let j = 0
        while j < n - i - 1 {
            if a[j] > a[j + 1] {
                let tmp = a[j]
                a[j] = a[j + 1]
                a[j + 1] = tmp
            }
            j = j + 1
        }
        i = i + 1
    }
}

let data = [5, 1, 4, 2, 8]
sort(data)
print(data)
`,
    expected: ["[1, 2, 4, 5, 8]"],
  },
  {
    name: "Optimizer demo",
    code: `// Constant folding, dead-code removal and unused variables
func area(r: float) -> float {
    let pi = 3.0 + 0.14159
    return pi * r * r
    print("never runs")
}

let seconds = 60 * 60 * 24
let debug = "temporary"
debug = "never read"
print(seconds)
if false {
    print("this branch is removed")
}
print(area(2.0))
print("Meh" + "ran")
`,
    expected: ["86400", "12.56636", "Mehran"],
  },
  {
    name: "Sindhi: wado ain ginti",
    code: `// Roman Sindhi keywords. Use the English / Sindhi switch above to rewrite it.
func wado(a: int, b: int) -> int {
    jekadahen a > b {
        motais a
    } nata {
        motais b
    }
}

rakhes nums = [12, 7, 30, 4]
rakhes sab_khan_wado = nums[0]
har n men nums {
    sab_khan_wado = wado(sab_khan_wado, n)
}
chaap("Sab khan wado: " + str(sab_khan_wado))

rakhes ginti = 1
jestain sachmen {
    jekadahen ginti > 3 {
        behares
    }
    chaap(ginti)
    ginti = ginti + 1
}
`,
    expected: ["Sab khan wado: 30", "1", "2", "3"],
  },
  {
    name: "Structs: students",
    code: `struct Student {
    name: string
    marks: [int]
}

func average(s: Student) -> float {
    let total = 0.0
    for m in s.marks {
        total = total + m
    }
    return total / len(s.marks)
}

func best(list: [Student]) -> Student {
    let top = list[0]
    for s in list {
        if average(s) > average(top) {
            top = s
        }
    }
    return top
}

let students: [Student] = [
    Student { name: "Ayesha", marks: [88, 92, 79] },
    Student { name: "Bilal", marks: [95, 90, 98] },
    Student { name: "Hamza", marks: [70, 85, 80] },
]
let winner = best(students)
print(winner.name + " has the best average: " + str(average(winner)))
print(students[2])
`,
    expected: ["Bilal has the best average: 94.33333333333333", 'Student { name: "Hamza", marks: [70, 85, 80] }'],
  },
  {
    name: "Strings: words and initials",
    code: `func initials(fullName: string) -> string {
    let result = ""
    for word in split(fullName, " ") {
        if len(word) > 0 {
            result = result + substr(word, 0, 1)
        }
    }
    return result
}

let sentence = "compilers turn source code into programs"
let words = split(sentence, " ")
print("words: " + str(len(words)))
print(initials("Muhammad Ali Jinnah"))
print(substr(sentence, 0, 9))
`,
    expected: ["words: 6", "MAJ", "compilers"],
  },
  {
    name: "Errors: type checker",
    code: `// This program has semantic errors on purpose.
func average(nums: [int]) -> int {
    let total = 0
    for n in nums {
        total = total + n
    }
    let avg: int = total / 2.0
    return avg
}

let scores = [80, 90, 70]
print("Average: " + average(scores))
print(count)
`,
  },
  {
    name: "Errors: syntax (Python style)",
    code: `// An AI model wrote this in Python style.
func isEven(n: int) -> bool:
    return n % 2 == 0

print(isEven(4))
`,
  },
];
