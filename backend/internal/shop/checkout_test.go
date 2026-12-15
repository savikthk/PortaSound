package shop

import (
	"strings"
	"testing"
)

func TestNormalize(t *testing.T) {
	valid := CartItem{SKU: "REED-BLUE", Quantity: 1, ExpectedPrice: 829000}
	other := CartItem{SKU: "LINE-2P-35", Quantity: 2, ExpectedPrice: 199000}
	c := Checkout{Name: " Тест ", Phone: "+70000000000", Items: []CartItem{valid, other}}
	if err := c.normalize(); err != nil || c.Name != "Тест" || c.Items[0] != other {
		t.Fatalf("normalization: %+v, %v", c, err)
	}
	for _, bad := range []Checkout{
		{Name: " ", Phone: c.Phone, Items: c.Items},
		{Name: "a\nb", Phone: c.Phone, Items: c.Items},
		{Name: strings.Repeat("я", 101), Phone: c.Phone, Items: c.Items},
		{Name: c.Name, Phone: "1234567", Items: c.Items},
		{Name: c.Name, Phone: c.Phone},
		{Name: c.Name, Phone: c.Phone, Items: []CartItem{valid, valid}},
		{Name: c.Name, Phone: c.Phone, Items: []CartItem{{SKU: "SKU", Quantity: -1, ExpectedPrice: 10}}},
		{Name: c.Name, Phone: c.Phone, Items: []CartItem{{SKU: "SKU", Quantity: 21, ExpectedPrice: 10}}},
		{Name: c.Name, Phone: c.Phone, Items: []CartItem{{SKU: "SKU", Quantity: 1}}},
	} {
		if err := bad.normalize(); err == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
}
