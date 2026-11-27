// The evaluation set: 30 tasks in three levels (10 easy, 10 medium, 10 hard). Each task names the exact function
// the AI must write, and has test calls with the output we expect.
// `solution` is our own correct answer; the tests check it so we know every task is fair.

export interface TestCase { call: string; expected: string }

export interface Task {
  id: string;
  level: "easy" | "medium" | "hard";
  title: string;
  prompt: string;
  tests: TestCase[];
  solution: string;
}

export const TASKS: Task[] = [
  // ---------- easy ----------
  {
    id: "sum", level: "easy", title: "Sum of an array",
    prompt: "Write a function sumArray(arr: [int]) -> int that returns the sum of all numbers in the array.",
    tests: [{ call: "print(sumArray([1, 2, 3, 4]))", expected: "10" }, { call: "print(sumArray([]))", expected: "0" }],
    solution: `func sumArray(arr: [int]) -> int {
    let total = 0
    for x in arr { total = total + x }
    return total
}`,
  },
  {
    id: "max2", level: "easy", title: "Larger of two numbers",
    prompt: "Write a function maxOfTwo(a: int, b: int) -> int that returns the larger of the two numbers.",
    tests: [{ call: "print(maxOfTwo(3, 7))", expected: "7" }, { call: "print(maxOfTwo(9, 2))", expected: "9" }, { call: "print(maxOfTwo(-1, -5))", expected: "-1" }],
    solution: `func maxOfTwo(a: int, b: int) -> int {
    if a > b { return a }
    return b
}`,
  },
  {
    id: "fizzbuzz", level: "easy", title: "FizzBuzz",
    prompt: 'Write a function fizzBuzz(n: int) -> string that returns "FizzBuzz" if n is divisible by 3 and 5, "Fizz" if only by 3, "Buzz" if only by 5, and otherwise the number as a string.',
    tests: [{ call: "print(fizzBuzz(3))", expected: "Fizz" }, { call: "print(fizzBuzz(10))", expected: "Buzz" }, { call: "print(fizzBuzz(15))", expected: "FizzBuzz" }, { call: "print(fizzBuzz(7))", expected: "7" }],
    solution: `func fizzBuzz(n: int) -> string {
    if n % 15 == 0 { return "FizzBuzz" }
    if n % 3 == 0 { return "Fizz" }
    if n % 5 == 0 { return "Buzz" }
    return str(n)
}`,
  },
  {
    id: "even", level: "easy", title: "Is it even?",
    prompt: "Write a function isEven(n: int) -> bool that returns true if n is even.",
    tests: [{ call: "print(isEven(4))", expected: "true" }, { call: "print(isEven(7))", expected: "false" }, { call: "print(isEven(0))", expected: "true" }],
    solution: `func isEven(n: int) -> bool {
    return n % 2 == 0
}`,
  },
  {
    id: "countdown", level: "easy", title: "Count down",
    prompt: "Write a function countDown(n: int) -> [int] that returns the numbers from n down to 1 in an array. For n = 0 it returns an empty array.",
    tests: [{ call: "print(countDown(3))", expected: "[3, 2, 1]" }, { call: "print(countDown(0))", expected: "[]" }],
    solution: `func countDown(n: int) -> [int] {
    let result: [int] = []
    let i = n
    while i >= 1 {
        push(result, i)
        i = i - 1
    }
    return result
}`,
  },
  // ---------- medium ----------
  {
    id: "prime", level: "medium", title: "Prime check",
    prompt: "Write a function isPrime(n: int) -> bool that returns true if n is a prime number.",
    tests: [{ call: "print(isPrime(2))", expected: "true" }, { call: "print(isPrime(15))", expected: "false" }, { call: "print(isPrime(17))", expected: "true" }, { call: "print(isPrime(1))", expected: "false" }],
    solution: `func isPrime(n: int) -> bool {
    if n < 2 { return false }
    let i = 2
    while i * i <= n {
        if n % i == 0 { return false }
        i = i + 1
    }
    return true
}`,
  },
  {
    id: "reverse", level: "medium", title: "Reverse an array",
    prompt: "Write a function reverse(arr: [int]) -> [int] that returns a new array with the elements in reverse order.",
    tests: [{ call: "print(reverse([1, 2, 3]))", expected: "[3, 2, 1]" }, { call: "print(reverse([]))", expected: "[]" }],
    solution: `func reverse(arr: [int]) -> [int] {
    let result: [int] = []
    let i = len(arr) - 1
    while i >= 0 {
        push(result, arr[i])
        i = i - 1
    }
    return result
}`,
  },
  {
    id: "factorial", level: "medium", title: "Factorial (recursion)",
    prompt: "Write a recursive function factorial(n: int) -> int that returns n! (factorial of 0 is 1).",
    tests: [{ call: "print(factorial(5))", expected: "120" }, { call: "print(factorial(0))", expected: "1" }],
    solution: `func factorial(n: int) -> int {
    if n <= 1 { return 1 }
    return n * factorial(n - 1)
}`,
  },
  {
    id: "vowels", level: "medium", title: "Count vowels",
    prompt: "Write a function countVowels(s: string) -> int that returns how many vowels (a, e, i, o, u, lowercase only) are in the string.",
    tests: [{ call: 'print(countVowels("education"))', expected: "5" }, { call: 'print(countVowels("sky"))', expected: "0" }],
    solution: `func countVowels(s: string) -> int {
    let count = 0
    for c in s {
        if c == "a" or c == "e" or c == "i" or c == "o" or c == "u" {
            count = count + 1
        }
    }
    return count
}`,
  },
  {
    id: "average", level: "medium", title: "Average",
    prompt: "Write a function average(nums: [int]) -> float that returns the average of the numbers as a float. The array is never empty.",
    tests: [{ call: "print(average([1, 2, 3, 4]))", expected: "2.5" }, { call: "print(average([5]))", expected: "5.0" }],
    solution: `func average(nums: [int]) -> float {
    let total = 0.0
    for n in nums { total = total + n }
    return total / len(nums)
}`,
  },
  // ---------- hard ----------
  {
    id: "bubble", level: "hard", title: "Bubble sort",
    prompt: "Write a function bubbleSort(arr: [int]) -> [int] that sorts the array in ascending order using bubble sort and returns it.",
    tests: [{ call: "print(bubbleSort([5, 1, 4, 2, 8]))", expected: "[1, 2, 4, 5, 8]" }, { call: "print(bubbleSort([2, 1]))", expected: "[1, 2]" }],
    solution: `func bubbleSort(arr: [int]) -> [int] {
    let n = len(arr)
    let i = 0
    while i < n {
        let j = 0
        while j < n - i - 1 {
            if arr[j] > arr[j + 1] {
                let tmp = arr[j]
                arr[j] = arr[j + 1]
                arr[j + 1] = tmp
            }
            j = j + 1
        }
        i = i + 1
    }
    return arr
}`,
  },
  {
    id: "bsearch", level: "hard", title: "Binary search",
    prompt: "Write a function binarySearch(arr: [int], target: int) -> int that searches a sorted array with binary search and returns the index of target, or -1 if it is not there.",
    tests: [{ call: "print(binarySearch([1, 3, 5, 7, 9], 7))", expected: "3" }, { call: "print(binarySearch([1, 3, 5], 4))", expected: "-1" }, { call: "print(binarySearch([2], 2))", expected: "0" }],
    solution: `func binarySearch(arr: [int], target: int) -> int {
    let low = 0
    let high = len(arr) - 1
    while low <= high {
        let mid = (low + high) / 2
        if arr[mid] == target { return mid }
        if arr[mid] < target { low = mid + 1 } else { high = mid - 1 }
    }
    return -1
}`,
  },
  {
    id: "fibmemo", level: "hard", title: "Fibonacci with an array",
    prompt: "Write a function fib(n: int) -> int that returns the n-th Fibonacci number (fib(0) = 0, fib(1) = 1), storing earlier results in an array so it is fast for n = 40.",
    tests: [{ call: "print(fib(10))", expected: "55" }, { call: "print(fib(40))", expected: "102334155" }, { call: "print(fib(0))", expected: "0" }],
    solution: `func fib(n: int) -> int {
    let memo = [0, 1]
    let i = 2
    while i <= n {
        push(memo, memo[i - 1] + memo[i - 2])
        i = i + 1
    }
    return memo[n]
}`,
  },
  {
    id: "gcd", level: "hard", title: "GCD (recursion)",
    prompt: "Write a recursive function gcd(a: int, b: int) -> int that returns the greatest common divisor using Euclid's algorithm.",
    tests: [{ call: "print(gcd(48, 18))", expected: "6" }, { call: "print(gcd(17, 5))", expected: "1" }],
    solution: `func gcd(a: int, b: int) -> int {
    if b == 0 { return a }
    return gcd(b, a % b)
}`,
  },
  {
    id: "palindrome", level: "hard", title: "Palindrome",
    prompt: "Write a function isPalindrome(s: string) -> bool that returns true if the string reads the same forwards and backwards.",
    tests: [{ call: 'print(isPalindrome("racecar"))', expected: "true" }, { call: 'print(isPalindrome("hello"))', expected: "false" }, { call: 'print(isPalindrome("a"))', expected: "true" }],
    solution: `func isPalindrome(s: string) -> bool {
    let i = 0
    let j = len(s) - 1
    while i < j {
        if s[i] != s[j] { return false }
        i = i + 1
        j = j - 1
    }
    return true
}`,
  },

  // ---------- 15 more: easy ----------
  {
    id: "abs", level: "easy", title: "Absolute value",
    prompt: "Write a function absolute(n: int) -> int that returns n without its minus sign.",
    tests: [{ call: "print(absolute(-7))", expected: "7" }, { call: "print(absolute(3))", expected: "3" }],
    solution: `func absolute(n: int) -> int {
    if n < 0 { return -n }
    return n
}`,
  },
  {
    id: "countpos", level: "easy", title: "Count positives",
    prompt: "Write a function countPositive(arr: [int]) -> int that returns how many numbers in the array are greater than zero.",
    tests: [{ call: "print(countPositive([1, -2, 3, 0]))", expected: "2" }, { call: "print(countPositive([]))", expected: "0" }],
    solution: `func countPositive(arr: [int]) -> int {
    let count = 0
    for x in arr {
        if x > 0 { count = count + 1 }
    }
    return count
}`,
  },
  {
    id: "repeat", level: "easy", title: "Repeat a string",
    prompt: "Write a function repeatString(s: string, n: int) -> string that returns s repeated n times.",
    tests: [{ call: 'print(repeatString("ab", 3))', expected: "ababab" }, { call: 'print(len(repeatString("x", 0)))', expected: "0" }],
    solution: `func repeatString(s: string, n: int) -> string {
    let result = ""
    let i = 0
    while i < n {
        result = result + s
        i = i + 1
    }
    return result
}`,
  },
  {
    id: "ctof", level: "easy", title: "Celsius to Fahrenheit",
    prompt: "Write a function celsiusToF(c: float) -> float that converts Celsius to Fahrenheit (F = C * 9 / 5 + 32).",
    tests: [{ call: "print(celsiusToF(100.0))", expected: "212.0" }, { call: "print(celsiusToF(-40.0))", expected: "-40.0" }],
    solution: `func celsiusToF(c: float) -> float {
    return c * 9 / 5 + 32
}`,
  },
  {
    id: "last", level: "easy", title: "Last element",
    prompt: "Write a function lastElement(arr: [int]) -> int that returns the last element of the array. The array is never empty.",
    tests: [{ call: "print(lastElement([4, 5, 6]))", expected: "6" }, { call: "print(lastElement([9]))", expected: "9" }],
    solution: `func lastElement(arr: [int]) -> int {
    return arr[len(arr) - 1]
}`,
  },
  // ---------- 15 more: medium ----------
  {
    id: "digits", level: "medium", title: "Sum of digits",
    prompt: "Write a function sumDigits(n: int) -> int that returns the sum of the digits of a non-negative number.",
    tests: [{ call: "print(sumDigits(1234))", expected: "10" }, { call: "print(sumDigits(0))", expected: "0" }],
    solution: `func sumDigits(n: int) -> int {
    let total = 0
    let m = n
    while m > 0 {
        total = total + m % 10
        m = m / 10
    }
    return total
}`,
  },
  {
    id: "words", level: "medium", title: "Count words",
    prompt: "Write a function countWords(s: string) -> int that returns how many words are in a sentence. Words are separated by single spaces and the sentence is not empty.",
    tests: [{ call: 'print(countWords("the quick brown fox"))', expected: "4" }, { call: 'print(countWords("hello"))', expected: "1" }],
    solution: `func countWords(s: string) -> int {
    return len(split(s, " "))
}`,
  },
  {
    id: "second", level: "medium", title: "Second largest",
    prompt: "Write a function secondLargest(arr: [int]) -> int that returns the second largest number. The array has at least two different numbers and no duplicates.",
    tests: [{ call: "print(secondLargest([5, 1, 9, 7]))", expected: "7" }, { call: "print(secondLargest([2, 3]))", expected: "2" }],
    solution: `func secondLargest(arr: [int]) -> int {
    let first = arr[0]
    let second = arr[1]
    if second > first {
        first = arr[1]
        second = arr[0]
    }
    let i = 2
    while i < len(arr) {
        if arr[i] > first {
            second = first
            first = arr[i]
        } else if arr[i] > second {
            second = arr[i]
        }
        i = i + 1
    }
    return second
}`,
  },
  {
    id: "distsq", level: "medium", title: "Distance with a struct",
    prompt: "Declare a struct Point with int fields x and y. Then write a function distSq(a: Point, b: Point) -> int that returns the squared distance between the two points.",
    tests: [{ call: "print(distSq(Point { x: 0, y: 0 }, Point { x: 3, y: 4 }))", expected: "25" }, { call: "print(distSq(Point { x: 1, y: 1 }, Point { x: 1, y: 1 }))", expected: "0" }],
    solution: `struct Point {
    x: int
    y: int
}

func distSq(a: Point, b: Point) -> int {
    let dx = a.x - b.x
    let dy = a.y - b.y
    return dx * dx + dy * dy
}`,
  },
  {
    id: "revstr", level: "medium", title: "Reverse a string",
    prompt: "Write a function reverseString(s: string) -> string that returns the string backwards.",
    tests: [{ call: 'print(reverseString("abc"))', expected: "cba" }, { call: 'print(len(reverseString("")))', expected: "0" }],
    solution: `func reverseString(s: string) -> string {
    let result = ""
    for c in s {
        result = c + result
    }
    return result
}`,
  },
  // ---------- 15 more: hard ----------
  {
    id: "anagram", level: "hard", title: "Anagram check",
    prompt: "Write a function isAnagram(a: string, b: string) -> bool that returns true if b uses exactly the same letters as a, the same number of times.",
    tests: [{ call: 'print(isAnagram("listen", "silent"))', expected: "true" }, { call: 'print(isAnagram("abc", "abd"))', expected: "false" }, { call: 'print(isAnagram("aab", "ab"))', expected: "false" }],
    solution: `func countOf(s: string, c: string) -> int {
    let n = 0
    for x in s {
        if x == c { n = n + 1 }
    }
    return n
}

func isAnagram(a: string, b: string) -> bool {
    if len(a) != len(b) { return false }
    for c in a {
        if countOf(a, c) != countOf(b, c) { return false }
    }
    return true
}`,
  },
  {
    id: "account", level: "hard", title: "Bank account (struct)",
    prompt: "Declare a struct Account with fields owner: string and balance: int. Write deposit(a: Account, amount: int), which adds amount to the balance, and withdraw(a: Account, amount: int) -> bool, which subtracts amount only if the balance is big enough and returns whether it did.",
    tests: [
      { call: 'let acc = Account { owner: "Ali", balance: 10 }; deposit(acc, 5); print(acc.balance)', expected: "15" },
      { call: 'let acc = Account { owner: "Sara", balance: 50 }; print(withdraw(acc, 80)); print(acc.balance)', expected: "false\n50" },
      { call: 'let acc = Account { owner: "Omar", balance: 50 }; print(withdraw(acc, 20)); print(acc.balance)', expected: "true\n30" },
    ],
    solution: `struct Account {
    owner: string
    balance: int
}

func deposit(a: Account, amount: int) {
    a.balance = a.balance + amount
}

func withdraw(a: Account, amount: int) -> bool {
    if amount > a.balance { return false }
    a.balance = a.balance - amount
    return true
}`,
  },
  {
    id: "sieve", level: "hard", title: "Primes up to n",
    prompt: "Write a function primesUpTo(n: int) -> [int] that returns all prime numbers from 2 up to n, in order.",
    tests: [{ call: "print(primesUpTo(20))", expected: "[2, 3, 5, 7, 11, 13, 17, 19]" }, { call: "print(primesUpTo(1))", expected: "[]" }],
    solution: `func primesUpTo(n: int) -> [int] {
    let result: [int] = []
    let k = 2
    while k <= n {
        let prime = true
        let d = 2
        while d * d <= k and prime {
            if k % d == 0 { prime = false }
            d = d + 1
        }
        if prime { push(result, k) }
        k = k + 1
    }
    return result
}`,
  },
  {
    id: "merge", level: "hard", title: "Merge two sorted arrays",
    prompt: "Write a function mergeSorted(a: [int], b: [int]) -> [int] that merges two sorted arrays into one sorted array.",
    tests: [{ call: "print(mergeSorted([1, 4, 9], [2, 3, 10]))", expected: "[1, 2, 3, 4, 9, 10]" }, { call: "print(mergeSorted([], [5]))", expected: "[5]" }],
    solution: `func mergeSorted(a: [int], b: [int]) -> [int] {
    let result: [int] = []
    let i = 0
    let j = 0
    while i < len(a) and j < len(b) {
        if a[i] <= b[j] {
            push(result, a[i])
            i = i + 1
        } else {
            push(result, b[j])
            j = j + 1
        }
    }
    while i < len(a) {
        push(result, a[i])
        i = i + 1
    }
    while j < len(b) {
        push(result, b[j])
        j = j + 1
    }
    return result
}`,
  },
  {
    id: "binary", level: "hard", title: "Number to binary",
    prompt: "Write a function toBinary(n: int) -> string that returns the binary form of a non-negative number as a string of 0s and 1s.",
    tests: [{ call: "print(toBinary(10))", expected: "1010" }, { call: "print(toBinary(0))", expected: "0" }, { call: "print(toBinary(1))", expected: "1" }],
    solution: `func toBinary(n: int) -> string {
    if n == 0 { return "0" }
    let result = ""
    let m = n
    while m > 0 {
        result = str(m % 2) + result
        m = m / 2
    }
    return result
}`,
  },
];

// The demo task from the walkthrough. Not part of the 15-task evaluation.
export const DEMO_TASK: Task = {
  id: "maxof", level: "easy", title: "Largest number in an array (demo)",
  prompt: "Write a function maxOf(arr: [int]) -> int that returns the largest number in the array. The array is never empty.",
  tests: [{ call: "print(maxOf([3, 9, 2]))", expected: "9" }, { call: "print(maxOf([-5, -2, -9]))", expected: "-2" }],
  solution: `func maxOf(arr: [int]) -> int {
    let best = arr[0]
    for x in arr {
        if x > best { best = x }
    }
    return best
}`,
};
