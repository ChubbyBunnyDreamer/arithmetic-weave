# How the math works

## Numbers on a grid

At grid position $(i,j)$, the default binomial source uses $\binom{i+j}{i}=(i+j)!/(i!\,j!)$. Pick a prime $p$ and choose **Prime multiplicity** to count how many times $p$ divides each coefficient, or **Modular residues** to use the remainder after division by $p$.

For example, $\binom{5}{2}=10$. With $p=2$, the multiplicity is 1 and the remainder is 0. Changing the prime changes the pattern across the grid.

## Calculating the values

Legendre's formula counts the factors of $p$ in $n!$ by adding $\lfloor n/p\rfloor+\lfloor n/p^2\rfloor+\cdots$. For a binomial coefficient, subtract the counts for $i!$ and $j!$ from the count for $(i+j)!$. By Kummer's theorem, that difference also equals the number of carries when adding $i$ and $j$ in base $p$.

Lucas's theorem lets the app find a binomial remainder from the base-$p$ digits of the two arguments. For the default vertical sampling direction, the app uses a row recurrence that tracks the prime factors and the remaining product separately.

The factorial source applies the same factor count to $n!$. Integer sources use factor counts or remainders, and the digit-sum source adds the digits of a number in base $p$.

## Drawing the pattern

The app scales the grid values to drive color and displacement. It draws the result as curved threads, mosaic tiles, or contour lines along equal values. Choose a plane, rosette, or spiral to change how the grid is laid out.
